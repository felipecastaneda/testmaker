import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { FieldPath, FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "./admin";
import { UserFacingError } from "./errors";
import { attemptIsOver, availabilityOf, DEFAULT_MAX_STUDENTS, isValidJoinCode, normalizeJoinCode } from "@/lib/assignments";
import type { JoinResult, PublicAssignmentInfo, StudentExamView } from "@/lib/exam-types";
import { attemptDeadline, cleanName, gradeAttempt, studentKeyOf, studentResult, type AttemptGrade } from "@/lib/grading";
import { isOpen, OPEN_MAX_LENGTH, orderOptions } from "@/lib/question-utils";
import { applyTry, EMPTY_PRACTICE, feedbackFor, isRight, modeOf, type PracticeFeedback, type PracticeState } from "@/lib/practice";
import { domainHint, emailAllowed, identityOf } from "@/lib/student-identity";
import { toStudentQuestion } from "@/lib/student-view";
import type { AssignmentStatus, QuestionData } from "@/lib/types";
import { seededShuffle } from "@/lib/utils";

/*
 * Data model
 *   assignments/{id}/attempts/{attemptId}
 *     tokenHash, studentName, studentId, studentKey, startedAt, deadline, order, answers,
 *     submittedAt?, submittedBy?, grade?, focusLosses, userAgent, updatedAt
 *
 * attemptId = sha256(assignmentId + studentKey): one attempt per student ID, enforced by
 * create(). Students have no account: their browser holds "<assignmentId>.<attemptId>.<secret>"
 * and we store only sha256(secret).
 */

const ASSIGNMENTS = "assignments";
const ATTEMPTS = "attempts";
const QUESTIONS = "questions";
const JOIN_CODES = "joinCodes";
/** Abuse guard: no class is this big. */
const MAX_ATTEMPTS_PER_ASSIGNMENT = 2_000;
const ID = /^[A-Za-z0-9_-]{1,200}$/;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** One attempt per student ID: the attempt's id is derived from it (online and paper alike). */
export const attemptIdFor = (assignmentId: string, studentKey: string) => sha256(`${assignmentId}:${studentKey}`).slice(0, 40);

export type StoredQuestion = QuestionData & { position: number; accepted?: string[] };

const NOT_AVAILABLE: Record<string, string> = {
  draft: "This exam isn't open yet. Check with your professor.",
  scheduled: "This exam isn't open yet.",
  closed: "This exam is closed.",
};

// ---------------------------------------------------------------------------
// Lookup
// ---------------------------------------------------------------------------

async function findByCode(rawCode: string) {
  const code = normalizeJoinCode(rawCode);
  if (!isValidJoinCode(code)) throw new UserFacingError("That code doesn't look right. Codes have 8 letters and numbers.");
  const db = adminDb();
  const codeSnap = await db.collection(JOIN_CODES).doc(code).get();
  const assignmentId = codeSnap.get("assignmentId") as string | undefined;
  const snap = assignmentId ? await db.collection(ASSIGNMENTS).doc(assignmentId).get() : null;
  if (!snap?.exists) throw new UserFacingError("There's no exam with that code. Check it with your professor.");
  return snap;
}

function availability(d: FirebaseFirestore.DocumentData) {
  return availabilityOf({ status: d.status, opensAt: d.opensAt ?? null, closesAt: d.closesAt ?? null });
}

export async function getPublicInfo(code: string): Promise<PublicAssignmentInfo> {
  const d = (await findByCode(code)).data()!;
  return {
    title: d.title,
    questionCount: d.questionCount,
    totalPoints: d.totalPoints,
    timeLimitMinutes: d.timeLimitMinutes ?? null,
    availability: availability(d),
    opensAt: d.opensAt ?? null,
    closesAt: d.closesAt ?? null,
    identity: identityOf(d.identity),
    askStudentId: d.askStudentId === true,
    allowedDomains: Array.isArray(d.allowedDomains) ? d.allowedDomains : [],
    sso: d.ssoProviderId ? { providerId: d.ssoProviderId, name: d.ssoName ?? "" } : null,
  };
}

export async function readQuestions(assignment: DocumentReference): Promise<Map<string, StoredQuestion>> {
  const snap = await assignment.collection(QUESTIONS).orderBy("position").get();
  return new Map(snap.docs.map((d) => [d.id, d.data() as StoredQuestion]));
}

interface AttemptContext {
  assignmentRef: DocumentReference;
  attemptRef: DocumentReference;
  assignment: FirebaseFirestore.DocumentData;
  attempt: FirebaseFirestore.DocumentData;
}

/** Resolve a student's token to their attempt. Any mismatch looks the same. */
async function loadAttempt(token: string): Promise<AttemptContext> {
  const invalid = () => new UserFacingError("This exam session isn't valid any more. Open the exam link again.");
  const [assignmentId, attemptId, secret] = token.split(".");
  if (!assignmentId || !attemptId || !secret || !ID.test(assignmentId) || !ID.test(attemptId) || secret.length < 20) throw invalid();
  const assignmentRef = adminDb().collection(ASSIGNMENTS).doc(assignmentId);
  const attemptRef = assignmentRef.collection(ATTEMPTS).doc(attemptId);
  const [assignmentSnap, attemptSnap] = await adminDb().getAll(assignmentRef, attemptRef);
  if (!assignmentSnap.exists || !attemptSnap.exists) throw invalid();
  const expected = Buffer.from(attemptSnap.get("tokenHash") as string, "hex");
  const actual = Buffer.from(sha256(secret), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw invalid();
  return { assignmentRef, attemptRef, assignment: assignmentSnap.data()!, attempt: attemptSnap.data()! };
}

// ---------------------------------------------------------------------------
// Grading and finishing
// ---------------------------------------------------------------------------

/** Submit (grade and lock) an attempt. Idempotent: a second call changes nothing. */
async function finish(ctx: AttemptContext, by: "student" | "deadline" | "teacher"): Promise<void> {
  const questions = [...(await readQuestions(ctx.assignmentRef)).values()];
  const db = adminDb();
  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ctx.attemptRef);
    if (fresh.get("submittedAt")) return;
    const grade = gradeAttempt(questions, fresh.get("answers") ?? {}, fresh.get("manual") ?? {});
    // Only the student's own document: a class submitting together never contends.
    tx.update(ctx.attemptRef, { submittedAt: new Date().toISOString(), submittedBy: by, grade, updatedAt: new Date().toISOString() });
  });
}

/** Time is up, or the professor closed the exam: lock in what was saved. */
/**
 * Is this attempt over? Its own deadline passed, the professor closed the exam, or the
 * window closed. Extra time from the professor outlasts the window, but not "Close now".
 */
function isOver(ctx: AttemptContext, now = Date.now()): boolean {
  return attemptIsOver(ctx.assignment as { status: AssignmentStatus }, ctx.attempt, now);
}

/** Submit every attempt whose time is up (professors see final grades without waiting for students). */
export async function finishExpiredAttempts(assignmentRef: DocumentReference): Promise<number> {
  const [assignmentSnap, attempts] = await Promise.all([assignmentRef.get(), assignmentRef.collection(ATTEMPTS).get()]);
  const assignment = assignmentSnap.data();
  if (!assignment) return 0;
  const expired = attempts.docs.filter((a) => !a.get("submittedAt") && attemptIsOver(assignment as { status: AssignmentStatus }, a.data()));
  for (const a of expired) await finish({ assignmentRef, attemptRef: a.ref, assignment, attempt: a.data() }, "deadline");
  return expired.length;
}

async function finishIfOver(ctx: AttemptContext): Promise<AttemptContext> {
  if (ctx.attempt.submittedAt || !isOver(ctx)) return ctx;
  await finish(ctx, "deadline");
  return { ...ctx, attempt: (await ctx.attemptRef.get()).data()! };
}

// ---------------------------------------------------------------------------
// The student's view
// ---------------------------------------------------------------------------

async function buildView(ctx: AttemptContext): Promise<StudentExamView> {
  const questions = await readQuestions(ctx.assignmentRef);
  const attemptId = ctx.attemptRef.id;
  const ordered = (ctx.attempt.order as string[]).map((id) => questions.get(id)).filter((q): q is StoredQuestion => !!q);
  const answers = (ctx.attempt.answers ?? {}) as Record<string, string>;
  const mode = modeOf(ctx.assignment.mode);
  const view: StudentExamView = {
    title: ctx.assignment.title,
    mode,
    studentName: ctx.attempt.studentName,
    status: ctx.attempt.submittedAt ? "submitted" : "in_progress",
    deadline: ctx.attempt.deadline ?? null,
    serverNow: new Date().toISOString(),
    questions: ordered.map((q) => toStudentQuestion(q, attemptId)),
    answers,
    totalPoints: ctx.assignment.totalPoints,
  };
  if (mode === "practice") {
    const showAnswers = ctx.assignment.showCorrectAnswers === true;
    const states = (ctx.attempt.practice ?? {}) as Record<string, PracticeState>;
    view.canReveal = showAnswers;
    view.practice = {};
    for (const q of ordered) {
      const feedback = states[q.id] ? feedbackFor(q, states[q.id], showAnswers) : null;
      if (feedback) view.practice[q.id] = feedback;
    }
  }
  if (ctx.attempt.submittedAt) {
    view.submittedAt = ctx.attempt.submittedAt;
    view.submittedBy = ctx.attempt.submittedBy;
    const grade = (ctx.attempt.grade as AttemptGrade | undefined) ?? gradeAttempt(ordered, answers, ctx.attempt.manual ?? {});
    view.result = studentResult(
      {
        resultsRelease: ctx.assignment.resultsRelease,
        resultsReleased: ctx.assignment.resultsReleased === true,
        showCorrectAnswers: ctx.assignment.showCorrectAnswers === true,
      },
      availability(ctx.assignment),
      ordered,
      answers,
      grade
    );
  }
  return view;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

interface Joiner {
  studentName: string;
  studentId: string;
  studentKey: string;
  /** Signed-in students only. */
  account: { uid: string; email: string; provider: string } | null;
}

const STUDENT_ID_PROBLEM = "Please enter your student ID (up to 40 characters).";

/** A student who typed their name and ID. */
function typedStudent(rawName: string, rawStudentId: string): Joiner {
  const studentName = cleanName(rawName);
  const studentId = cleanName(rawStudentId);
  const studentKey = studentKeyOf(studentId);
  if (!studentName || studentName.length > 80) throw new UserFacingError("Please enter your full name (up to 80 characters).");
  if (!studentKey || studentId.length > 40) throw new UserFacingError(STUDENT_ID_PROBLEM);
  return { studentName, studentId, studentKey, account: null };
}

/**
 * A student who signed in (Google, or the institution's own sign-in): the account decides who
 * they are. One attempt per account.
 *   Google: the email must be verified and match the assignment's allowed domains.
 *   School sign-in: the account must come from the provider copied onto the assignment; that
 *   identity provider is the school's own, so it vouches for the student (SAML providers often
 *   don't send an "email verified" flag, and may send no email at all).
 */
async function signedInStudent(d: FirebaseFirestore.DocumentData, idToken: string | null, rawStudentId: string): Promise<Joiner> {
  const sso = identityOf(d.identity) === "sso";
  const expected: string = sso ? d.ssoProviderId : "google.com";
  const label = sso ? (d.ssoName || "your school account") : "Google";
  if (!idToken) throw new UserFacingError(`Sign in with ${label} to take this exam.`);
  let decoded;
  try {
    decoded = await adminAuth().verifyIdToken(idToken);
  } catch {
    throw new UserFacingError("Your sign-in has expired. Sign in again.");
  }
  if (!expected || decoded.firebase?.sign_in_provider !== expected) throw new UserFacingError(`Sign in with ${label} to take this exam.`);
  const email = decoded.email?.toLowerCase() ?? null;
  if (!sso) {
    if (!email || !decoded.email_verified) throw new UserFacingError("Your Google account has no verified email address.");
    const domains: string[] = Array.isArray(d.allowedDomains) ? d.allowedDomains : [];
    if (!emailAllowed(email, domains)) {
      throw new UserFacingError(`This exam needs your ${domainHint(domains)} account; ${email} can't take it. Sign in with your school account.`);
    }
  }
  const typedId = cleanName(rawStudentId);
  const askId = d.askStudentId === true || (sso && !email); // without an email, the ID is how the professor knows them
  if (askId && (!studentKeyOf(typedId) || typedId.length > 40)) throw new UserFacingError(STUDENT_ID_PROBLEM);
  return {
    studentName: (cleanName(decoded.name ?? "") || email || typedId).slice(0, 80),
    studentId: askId ? typedId : (email ?? decoded.uid),
    studentKey: `uid:${decoded.uid}`,
    account: { uid: decoded.uid, email: email ?? "", provider: expected },
  };
}

export async function joinAssignment(
  code: string,
  rawName: string,
  rawStudentId: string,
  userAgent: string,
  idToken: string | null = null
): Promise<JoinResult> {
  const snap = await findByCode(code);
  const d = snap.data()!;
  const now = availability(d);
  if (now !== "open") throw new UserFacingError(NOT_AVAILABLE[now]);

  const joiner = identityOf(d.identity) === "name_and_id" ? typedStudent(rawName, rawStudentId) : await signedInStudent(d, idToken, rawStudentId);
  const { studentName, studentId, studentKey } = joiner;

  const assignmentRef = snap.ref;
  const attemptRef = assignmentRef.collection(ATTEMPTS).doc(attemptIdFor(snap.id, studentKey));
  const secret = randomBytes(32).toString("base64url");

  // Signed in again (another device, cleared browser): resume the same attempt with a new
  // token. The old token stops working, so only one device at a time can answer.
  if (joiner.account && (await attemptRef.get()).exists) {
    await attemptRef.update({ tokenHash: sha256(secret), userAgent: userAgent.slice(0, 200), resumedAt: new Date().toISOString() });
    const token = `${snap.id}.${attemptRef.id}.${secret}`;
    return { token, view: await getExamView(token) };
  }

  const questionIds = [...(await readQuestions(assignmentRef)).keys()];
  const order = d.shuffleQuestions ? seededShuffle(questionIds, attemptRef.id) : questionIds;
  const startedAt = new Date();

  // The professor's student limit. A count, not a shared counter, so a whole class joining
  // at once never queues on one document (approximate under a burst; it's an abuse guard).
  const limit = Math.min(d.maxStudents ?? DEFAULT_MAX_STUDENTS, MAX_ATTEMPTS_PER_ASSIGNMENT);
  if ((await assignmentRef.collection(ATTEMPTS).count().get()).data().count >= limit) {
    throw new UserFacingError("This exam has reached its student limit. Ask your professor.");
  }

  try {
    // create() fails if this student ID already has an attempt: one attempt per ID, no lock.
    await attemptRef.create({
      tokenHash: sha256(secret),
      studentName,
      studentId,
      studentKey,
      ...(joiner.account ? { uid: joiner.account.uid, email: joiner.account.email || null, provider: joiner.account.provider } : {}),
      startedAt: startedAt.toISOString(),
      deadline: attemptDeadline(startedAt, d.closesAt ?? null, d.timeLimitMinutes ?? null),
      order,
      answers: {},
      focusLosses: 0,
      userAgent: userAgent.slice(0, 200),
      updatedAt: startedAt.toISOString(),
    });
  } catch (error) {
    if ((error as { code?: number }).code === 6) {
      throw new UserFacingError(
        "An attempt with this student ID has already started. Continue on the device where you started, or ask your professor for help."
      );
    }
    throw error;
  }

  const token = `${snap.id}.${attemptRef.id}.${secret}`;
  return { token, view: await getExamView(token) };
}

export async function getExamView(token: string): Promise<StudentExamView> {
  return buildView(await finishIfOver(await loadAttempt(token)));
}

/** Save (or with `option` null, clear) one answer. Refused once the attempt is over. */
export async function saveAnswer(token: string, questionId: string, option: string | null): Promise<void> {
  const ctx = await finishIfOver(await loadAttempt(token));
  if (ctx.attempt.submittedAt) throw new UserFacingError("This exam has already been submitted.");
  // In practice mode the graded answer is the first checked try, so answers only come from checkAnswer.
  if (modeOf(ctx.assignment.mode) === "practice") throw new UserFacingError("Use Check to answer in practice mode.");
  if (!(ctx.attempt.order as string[]).includes(questionId)) throw new UserFacingError("That question isn't part of this exam.");
  if (option !== null) {
    const q = (await ctx.assignmentRef.collection(QUESTIONS).doc(questionId).get()).data() as StoredQuestion | undefined;
    if (!q) throw new UserFacingError("That question isn't part of this exam.");
    if (isOpen(q)) {
      checkWrittenAnswer(q, option);
      // An emptied text box clears the answer.
      if (!option.trim()) option = null;
    } else if (!orderOptions(q, ctx.attemptRef.id).includes(option)) {
      throw new UserFacingError("That answer isn't one of the options.");
    }
  }
  await ctx.attemptRef.update(
    new FieldPath("answers", questionId),
    option === null ? FieldValue.delete() : option,
    "updatedAt",
    new Date().toISOString()
  );
}

// ---------------------------------------------------------------------------
// Practice mode
// ---------------------------------------------------------------------------

/**
 * Check one try in practice mode. The first try becomes the graded answer; later tries only
 * update the practice record. In a transaction, so two quick taps can't both be "first".
 */
export async function checkAnswer(token: string, questionId: string, option: string): Promise<PracticeFeedback> {
  return updatePractice(token, questionId, (state, q, ctx) => {
    if (isOpen(q)) {
      // A written answer can't be checked automatically: it's saved once (the professor grades it)
      // and the model answer is shown to compare with.
      checkWrittenAnswer(q, option);
      if (!option.trim()) throw new UserFacingError("Write your answer first.");
      if (state.tries > 0) return { state, firstAnswer: null };
      return { state: { ...state, tries: 1, revealed: true }, firstAnswer: option };
    }
    if (!orderOptions(q, ctx.attemptRef.id).includes(option)) throw new UserFacingError("That answer isn't one of the options.");
    return { state: applyTry(state, isRight(q, option), option), firstAnswer: option };
  });
}

function checkWrittenAnswer(q: StoredQuestion, text: string) {
  const max = q.type === "essay" ? OPEN_MAX_LENGTH.essay : OPEN_MAX_LENGTH.short_answer;
  if (text.length > max) throw new UserFacingError(`Answers to this question are limited to ${max} characters.`);
}

/** After at least one wrong try: show the answer and end the question (only if the professor shows answers). */
export async function revealAnswer(token: string, questionId: string): Promise<PracticeFeedback> {
  return updatePractice(token, questionId, (state, _q, ctx) => {
    if (ctx.assignment.showCorrectAnswers !== true) throw new UserFacingError("Your professor doesn't show answers for this practice.");
    if (state.tries === 0) throw new UserFacingError("Try an answer first.");
    return { state: state.solved ? state : { ...state, revealed: true }, firstAnswer: null };
  });
}

async function updatePractice(
  token: string,
  questionId: string,
  change: (state: PracticeState, q: StoredQuestion, ctx: AttemptContext) => { state: PracticeState; firstAnswer: string | null }
): Promise<PracticeFeedback> {
  const ctx = await finishIfOver(await loadAttempt(token));
  if (modeOf(ctx.assignment.mode) !== "practice") throw new UserFacingError("This isn't a practice exam.");
  if (!(ctx.attempt.order as string[]).includes(questionId)) throw new UserFacingError("That question isn't part of this exam.");
  const q = (await ctx.assignmentRef.collection(QUESTIONS).doc(questionId).get()).data() as StoredQuestion | undefined;
  if (!q) throw new UserFacingError("That question isn't part of this exam.");

  return adminDb().runTransaction(async (tx) => {
    const fresh = await tx.get(ctx.attemptRef);
    const attempt = fresh.data()!;
    if (attempt.submittedAt) throw new UserFacingError("This exam has already been submitted.");
    if (attemptIsOver(ctx.assignment as Parameters<typeof attemptIsOver>[0], attempt)) {
      throw new UserFacingError("Time is up: your answers have been submitted.");
    }
    const before = ((attempt.practice ?? {}) as Record<string, PracticeState>)[questionId] ?? EMPTY_PRACTICE;
    const { state, firstAnswer } = change(before, q, ctx);
    const now = new Date().toISOString();
    const answers = (attempt.answers ?? {}) as Record<string, string>;
    const isFirst = firstAnswer !== null && answers[questionId] === undefined && state.tries > before.tries;
    if (isFirst) {
      tx.update(ctx.attemptRef, new FieldPath("practice", questionId), state, new FieldPath("answers", questionId), firstAnswer, "updatedAt", now);
    } else {
      tx.update(ctx.attemptRef, new FieldPath("practice", questionId), state, "updatedAt", now);
    }
    return feedbackFor(q, state, ctx.assignment.showCorrectAnswers === true)!;
  });
}

export async function submitAttempt(token: string): Promise<StudentExamView> {
  const ctx = await loadAttempt(token);
  if (!ctx.attempt.submittedAt) await finish(ctx, isOver(ctx) ? "deadline" : "student");
  return getExamView(token);
}

/**
 * Count a time the student left the exam page (switched tab/app, minimized). Shown to the
 * professor as information only: it can't prove or prevent cheating.
 */
export async function recordFocusLoss(token: string): Promise<void> {
  const ctx = await loadAttempt(token);
  if (ctx.attempt.submittedAt) return;
  await ctx.attemptRef.update({ focusLosses: FieldValue.increment(1), updatedAt: new Date().toISOString() });
}
