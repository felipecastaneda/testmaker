import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "./admin";
import { getAccessible, requireEditable, toSummary } from "./assignments-repo";
import { finishExpiredAttempts, readQuestions, type StoredQuestion } from "./attempts-repo";
import { aiGradingEnabled } from "./ai-grading-repo";
import { readClassList } from "./paper-repo";
import { deleteScan } from "./scans-store";
import type { AuthedUser } from "./auth";
import { UserFacingError } from "./errors";
import { MAX_TIME_LIMIT_MINUTES } from "@/lib/assignments";
import { studentRows, type GradebookAttempt, type GradebookView } from "@/lib/gradebook";
import { gradeAttempt, type AttemptGrade, type ManualGrade } from "@/lib/grading";
import { isOpen, isTrueFalse, pointsOf } from "@/lib/question-utils";
import type { QuestionData } from "@/lib/types";

const ATTEMPTS = "attempts";
const QUESTIONS = "questions";
const ATTEMPT_NOT_FOUND = "That student's attempt no longer exists. Refresh the gradebook.";

const allOptions = (q: QuestionData) => (isOpen(q) ? [] : isTrueFalse(q) ? ["True", "False"] : [q.correctAnswer, ...q.distractors]);

/** Everything a professor needs to grade an assignment. Finishes attempts whose time is up first. */
export async function getGradebook(user: AuthedUser, id: string): Promise<GradebookView> {
  const { ref, canEdit } = await getAccessible(user, id);
  await finishExpiredAttempts(ref);
  const [snap, questions, attempts, classList] = await Promise.all([ref.get(), readQuestions(ref), ref.collection(ATTEMPTS).get(), readClassList(ref)]);
  const firsts = attempts.docs.filter((d) => d.get("retry") !== true);
  const assignment = toSummary(snap.id, snap.data()!, canEdit, {
    started: firsts.length,
    submitted: firsts.filter((d) => d.get("submittedAt")).length,
  });
  const extraOf = new Map(firsts.map((d) => [d.id, Number(d.get("extraAttempts")) || 0]));
  const allAttempts = attempts.docs.map(
    (d): GradebookAttempt => ({
      id: d.id,
      studentName: d.get("studentName"),
      studentId: d.get("studentId"),
      status: d.get("submittedAt") ? "submitted" : "in_progress",
      startedAt: d.get("startedAt"),
      submittedAt: d.get("submittedAt") ?? null,
      submittedBy: d.get("submittedBy") ?? null,
      deadline: d.get("deadline") ?? null,
      extended: d.get("extended") === true,
      answers: d.get("answers") ?? {},
      grade: (d.get("grade") as AttemptGrade | undefined) ?? null,
      focusLosses: d.get("focusLosses") ?? 0,
      source: d.get("source") === "paper" ? "paper" : "online",
      variant: d.get("variant") ?? null,
      entry: d.get("entry") ?? null,
      hasScan: !!d.get("scan"),
      email: d.get("email") ?? null,
      aiSuggestions: d.get("aiSuggestion") ?? {},
      tries: Object.fromEntries(Object.entries((d.get("practice") ?? {}) as Record<string, { tries?: number }>).map(([k, v]) => [k, v?.tries ?? 0])),
      attemptNumber: typeof d.get("attemptNumber") === "number" ? d.get("attemptNumber") : 1,
      baseId: d.get("baseAttemptId") ?? d.id,
      extraAttempts: extraOf.get(d.get("baseAttemptId") ?? d.id) ?? 0,
    })
  );
  return {
    classList: snap.get("delivery") === "paper" ? classList : [],
    aiGrading: canEdit && (await aiGradingEnabled(snap.get("orgId"))),
    assignment,
    attempts: studentRows(allAttempts, assignment.attemptScoring),
    allAttempts,
    questions: [...questions.values()].map((q) => ({
      id: q.id,
      question: q.question,
      correctAnswer: q.correctAnswer,
      options: allOptions(q),
      points: pointsOf(q),
      accepted: q.accepted ?? [],
      ...(isOpen(q) ? { open: true, type: q.type, rubric: q.rubric ?? [] } : {}),
    })),
  };
}

/** Show (or hide again) results to students, whatever the release rule. */
export async function setResultsReleased(user: AuthedUser, id: string, released: boolean): Promise<void> {
  const { ref } = await requireEditable(user, id);
  await ref.update({ resultsReleased: released, updatedAt: new Date().toISOString() });
}

/**
 * Delete a student's attempt so they can start again (switched device, or someone else
 * used their ID). Their answers and grade are gone; their old link stops working.
 * With several attempts (practice), every attempt of that student is deleted.
 */
export async function resetAttempt(user: AuthedUser, id: string, attemptId: string): Promise<void> {
  const { ref } = await requireEditable(user, id);
  const snap = await ref.collection(ATTEMPTS).doc(attemptId).get();
  if (!snap.exists) throw new UserFacingError(ATTEMPT_NOT_FOUND);
  const baseId: string = snap.get("baseAttemptId") ?? attemptId;
  const retries = await ref.collection(ATTEMPTS).where("baseAttemptId", "==", baseId).get();
  const batch = adminDb().batch();
  retries.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(ref.collection(ATTEMPTS).doc(baseId));
  await batch.commit();
  await deleteScan(id, baseId); // paper attempts may have a scanned sheet
}

/**
 * "Give another attempt" (practice): one more try for this student, without deleting anything.
 * Stored on their first attempt; it adds to the assignment's number of attempts.
 */
export async function grantExtraAttempt(user: AuthedUser, id: string, attemptId: string): Promise<void> {
  const { ref, snap } = await requireEditable(user, id);
  if (snap.get("mode") !== "practice" || snap.get("delivery") === "paper") {
    throw new UserFacingError("Only practice assignments allow more than one attempt.");
  }
  if (snap.get("maxAttempts") === null) throw new UserFacingError("This practice already allows unlimited attempts.");
  const attempt = await ref.collection(ATTEMPTS).doc(attemptId).get();
  if (!attempt.exists) throw new UserFacingError(ATTEMPT_NOT_FOUND);
  const baseRef = ref.collection(ATTEMPTS).doc(attempt.get("baseAttemptId") ?? attemptId);
  await baseRef.update({ extraAttempts: FieldValue.increment(1), updatedAt: new Date().toISOString() });
}

/**
 * Give one in-progress student extra minutes (accommodations). The new deadline counts from
 * their current one, or from now if that already passed, and it outlasts the closing time.
 */
export async function extendAttempt(user: AuthedUser, id: string, attemptId: string, minutes: number): Promise<string> {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_TIME_LIMIT_MINUTES) {
    throw new UserFacingError(`Extra time must be between 1 and ${MAX_TIME_LIMIT_MINUTES} minutes.`);
  }
  const { ref, snap } = await requireEditable(user, id);
  if (snap.get("status") === "closed") throw new UserFacingError("Reopen the assignment before giving extra time.");
  const attemptRef = ref.collection(ATTEMPTS).doc(attemptId);
  return adminDb().runTransaction(async (tx) => {
    const attempt = await tx.get(attemptRef);
    if (!attempt.exists) throw new UserFacingError(ATTEMPT_NOT_FOUND);
    if (attempt.get("submittedAt")) throw new UserFacingError("This student has already submitted.");
    const now = Date.now();
    const current = attempt.get("deadline") ?? snap.get("closesAt") ?? null;
    // No time limit and no closing time: there's nothing to extend (and adding one would create a limit).
    if (!current) throw new UserFacingError("This student has no time limit, so there's nothing to extend.");
    const base = Math.max(now, Date.parse(current));
    const deadline = new Date(base + minutes * 60_000).toISOString();
    tx.update(attemptRef, { deadline, extended: true, updatedAt: new Date().toISOString() });
    return deadline;
  });
}

/**
 * Change how one question is graded and recompute every submitted attempt.
 * `accepted`: extra options counted as correct, ["*"] for full credit, [] to undo.
 */
export async function regradeQuestion(user: AuthedUser, id: string, questionId: string, accepted: string[]): Promise<void> {
  const { ref } = await requireEditable(user, id);
  const db = adminDb();
  const questionRef = ref.collection(QUESTIONS).doc(questionId);
  const question = (await questionRef.get()).data() as QuestionData | undefined;
  if (!question) throw new UserFacingError("That question isn't part of this assignment.");
  const options = allOptions(question);
  const clean = accepted.includes("*") ? ["*"] : [...new Set(accepted)].filter((o) => o !== question.correctAnswer);
  if (!clean.every((o) => o === "*" || options.includes(o))) throw new UserFacingError("Only this question's own options can be accepted.");

  await questionRef.update({ accepted: clean });
  await ref.update({
    regrades: FieldValue.arrayUnion({ questionId, accepted: clean, at: new Date().toISOString(), by: user.uid }),
    updatedAt: new Date().toISOString(),
  });

  // Recompute grades with the updated key. In-progress attempts are graded when they finish.
  const questions = [...(await readQuestions(ref)).values()];
  const attempts = await ref.collection(ATTEMPTS).get();
  const writer = db.bulkWriter();
  for (const a of attempts.docs) {
    if (!a.get("submittedAt")) continue;
    writer.update(a.ref, { grade: gradeAttempt(questions, a.get("answers") ?? {}, a.get("manual") ?? {}) });
  }
  await writer.close();
}

// ---------------------------------------------------------------------------
// Grading written answers
// ---------------------------------------------------------------------------

async function openQuestion(ref: FirebaseFirestore.DocumentReference, questionId: string): Promise<StoredQuestion> {
  const q = (await ref.collection(QUESTIONS).doc(questionId).get()).data() as StoredQuestion | undefined;
  if (!q) throw new UserFacingError("That question isn't part of this assignment.");
  if (!isOpen(q)) throw new UserFacingError("Only written answers are graded by hand.");
  return q;
}

/** Recompute an attempt's grade with its manual grades (only once it's submitted). */
function regraded(questions: StoredQuestion[], attempt: FirebaseFirestore.DocumentData, manual: Record<string, ManualGrade>) {
  return attempt.submittedAt ? { grade: gradeAttempt(questions, attempt.answers ?? {}, manual) } : {};
}

/**
 * Grade one written answer: points per rubric line (0 up to that line's points) and an optional
 * comment for the student. Replaces any earlier grade for that answer.
 */
export async function gradeOpenAnswer(
  user: AuthedUser,
  id: string,
  attemptId: string,
  questionId: string,
  criteria: Record<string, number>,
  comment: string
): Promise<AttemptGrade | null> {
  const { ref } = await requireEditable(user, id);
  const q = await openQuestion(ref, questionId);
  const rubric = q.rubric ?? [];
  const clean: Record<string, number> = {};
  for (const c of rubric) {
    const value = criteria[c.id] ?? 0;
    if (!Number.isFinite(value) || value < 0 || value > c.points || Math.round(value * 2) !== value * 2) {
      throw new UserFacingError(`"${c.description}" can get 0 to ${c.points} points, in halves.`);
    }
    clean[c.id] = value;
  }
  if (Object.keys(criteria).some((k) => !rubric.some((c) => c.id === k))) throw new UserFacingError("That rubric line isn't part of this question.");
  const points = Object.values(clean).reduce((s, x) => s + x, 0);
  const grade: ManualGrade = {
    criteria: clean,
    points,
    ...(comment.trim() ? { comment: comment.trim().slice(0, 2_000) } : {}),
    gradedBy: user.uid,
    gradedAt: new Date().toISOString(),
  };

  const questions = [...(await readQuestions(ref)).values()];
  const attemptRef = ref.collection(ATTEMPTS).doc(attemptId);
  return adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(attemptRef);
    if (!snap.exists) throw new UserFacingError(ATTEMPT_NOT_FOUND);
    const attempt = snap.data()!;
    const manual = { ...((attempt.manual ?? {}) as Record<string, ManualGrade>), [questionId]: grade };
    const update = { manual, ...regraded(questions, attempt, manual), updatedAt: new Date().toISOString() };
    tx.update(attemptRef, update);
    return (update as { grade?: AttemptGrade }).grade ?? null;
  });
}

/** Give 0 points to every submitted attempt that left this written question blank. Returns how many. */
export async function zeroBlankAnswers(user: AuthedUser, id: string, questionId: string): Promise<number> {
  const { ref } = await requireEditable(user, id);
  await openQuestion(ref, questionId);
  const questions = [...(await readQuestions(ref)).values()];
  const attempts = await ref.collection(ATTEMPTS).get();
  const writer = adminDb().bulkWriter();
  let count = 0;
  const now = new Date().toISOString();
  for (const a of attempts.docs) {
    const data = a.data();
    const blank = !(typeof data.answers?.[questionId] === "string" && data.answers[questionId].trim());
    // Paper answers are written on the sheet, not typed into TestMaker: never "blank" here.
    if (!data.submittedAt || !blank || data.manual?.[questionId] || data.source === "paper") continue;
    const manual = { ...((data.manual ?? {}) as Record<string, ManualGrade>), [questionId]: { criteria: {}, points: 0, gradedBy: user.uid, gradedAt: now } };
    writer.update(a.ref, { manual, ...regraded(questions, data, manual), updatedAt: now });
    count++;
  }
  await writer.close();
  return count;
}
