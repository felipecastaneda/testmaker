import "server-only";
import { randomBytes, randomInt } from "node:crypto";
import type { DocumentReference } from "firebase-admin/firestore";
import { adminDb } from "./admin";
import type { AuthedUser } from "./auth";
import { UserFacingError } from "./errors";
import { loadTest } from "./tests-repo";
import { getCourseAccess, listViewableCourses, requireCourseAccess } from "./workspace";
import { deleteAssignmentScans } from "./scans-store";
import { copyImagesForAssignment, deleteAssignmentImages } from "./images-store";
import { getDeliveryModes, getStudentSettings } from "./settings-repo";
import { availabilityOf, DEFAULT_MAX_STUDENTS, makeJoinCode, validateAssignmentOptions } from "@/lib/assignments";
import { paperProblem } from "@/lib/paper";
import { modeOf } from "@/lib/practice";
import { scoringOf } from "@/lib/attempts";
import { identityOf, type StudentIdentity } from "@/lib/student-identity";
import { totalPoints } from "@/lib/question-utils";
import type { AssignmentOptions, AssignmentStatus, AssignmentSummary, PaperOptions, QuestionData } from "@/lib/types";

/*
 * Data model
 *   assignments/{id}                 options + { orgId, courseId, testId, testVersion, status, joinCode,
 *                                     questionCount, totalPoints, maxStudents, resultsReleased, ... }
 *   Started/submitted counts come from the attempts themselves (countAttempts), never a shared counter.
 *   assignments/{id}/questions/{qid} frozen copy of the test's questions (incl. the answer key) + position
 *   joinCodes/{code}                 { assignmentId } so students can find an assignment by its code
 *
 * Paper assignments (delivery "paper") have `paper: { versions, idLength, idCharset, seed }` and no
 * join code; the professor types (or scans) their attempts in (paper-repo).
 *
 * An assignment is a snapshot: editing the test afterwards never changes it.
 */

const ASSIGNMENTS = "assignments";
const QUESTIONS = "questions";
const JOIN_CODES = "joinCodes";
const NOT_FOUND = "Assignment not found.";
const IN_LIMIT = 30;

/**
 * Started/submitted counts, counted from the attempts (no shared counter that students write to).
 * Counts students, not attempts: retries (practice) are left out. A retry only exists after the
 * student submitted their first attempt, so the first attempts alone give both numbers.
 */
export async function countAttempts(ref: DocumentReference): Promise<{ started: number; submitted: number }> {
  const attempts = ref.collection("attempts");
  const [started, submitted, retries] = await Promise.all([
    attempts.count().get(),
    attempts.where("submittedAt", ">", "").count().get(),
    attempts.where("retry", "==", true).select("submittedAt").get(),
  ]);
  const retriesSubmitted = retries.docs.filter((d) => typeof d.get("submittedAt") === "string" && d.get("submittedAt")).length;
  return { started: started.data().count - retries.size, submitted: submitted.data().count - retriesSubmitted };
}

export function toSummary(
  id: string,
  d: FirebaseFirestore.DocumentData,
  canEdit: boolean,
  stats: { started: number; submitted: number }
): AssignmentSummary {
  const paper = d.delivery === "paper" && d.paper ? d.paper : null;
  return {
    id,
    delivery: paper ? "paper" : "online",
    paper: paper ? { versions: paper.versions, idLength: paper.idLength, idCharset: paper.idCharset } : null,
    orgId: d.orgId,
    courseId: d.courseId,
    testId: d.testId,
    testVersion: d.testVersion,
    title: d.title,
    mode: modeOf(d.mode),
    maxAttempts: d.mode === "practice" ? (d.maxAttempts === null ? null : typeof d.maxAttempts === "number" ? d.maxAttempts : 1) : 1,
    attemptScoring: scoringOf(d.attemptScoring),
    opensAt: d.opensAt ?? null,
    closesAt: d.closesAt ?? null,
    timeLimitMinutes: d.timeLimitMinutes ?? null,
    shuffleQuestions: d.shuffleQuestions === true,
    resultsRelease: d.resultsRelease,
    showCorrectAnswers: d.showCorrectAnswers === true,
    status: d.status,
    availability: availabilityOf({ status: d.status, opensAt: d.opensAt ?? null, closesAt: d.closesAt ?? null }),
    joinCode: d.joinCode ?? "",
    questionCount: d.questionCount ?? 0,
    totalPoints: d.totalPoints ?? 0,
    stats,
    maxStudents: d.maxStudents ?? DEFAULT_MAX_STUDENTS,
    identity: identityOf(d.identity),
    askStudentId: d.askStudentId === true,
    allowedDomains: Array.isArray(d.allowedDomains) ? d.allowedDomains : [],
    sso: d.ssoProviderId ? { providerId: d.ssoProviderId, name: d.ssoName ?? "" } : null,
    resultsReleased: d.resultsReleased === true,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    canEdit,
  };
}

/** Load an assignment the user can see, with whether they may change it. */
export async function getAccessible(user: AuthedUser, id: string) {
  if (!id || id.includes("/")) throw new UserFacingError(NOT_FOUND);
  const ref = adminDb().collection(ASSIGNMENTS).doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new UserFacingError(NOT_FOUND);
  // Same message for "missing" and "not yours" so ids can't be probed.
  const course = await getCourseAccess(user, snap.get("courseId"));
  if (!course) throw new UserFacingError(NOT_FOUND);
  return { ref, snap, canEdit: course.access.edit };
}

export async function requireEditable(user: AuthedUser, id: string) {
  const found = await getAccessible(user, id);
  if (!found.canEdit) throw new UserFacingError("You can view this assignment but not change it.");
  return found;
}

/** What an assignment stores about who may sign in: domains for Google, the provider for school sign-in. */
function identityFields(identity: StudentIdentity, students: Awaited<ReturnType<typeof getStudentSettings>>) {
  if (identity === "sso" && !students.sso) {
    throw new UserFacingError("School sign-in isn't set up for your institution yet (Settings → Organization → School sign-in).");
  }
  return {
    allowedDomains: identity === "google" ? students.allowedDomains : [],
    ssoProviderId: identity === "sso" ? students.sso!.providerId : null,
    ssoName: identity === "sso" ? students.sso!.name : null,
  };
}

function checkOptions(options: Pick<AssignmentOptions, "opensAt" | "closesAt" | "timeLimitMinutes">) {
  const problem = validateAssignmentOptions(options);
  if (problem) throw new UserFacingError(problem);
}

/**
 * Snapshot a test into a new assignment. With `paper` it's a paper exam (printed versions and
 * answer sheets, no join code); otherwise it's online and `open` decides draft vs open.
 */
export async function createAssignment(
  user: AuthedUser,
  testId: string,
  options: AssignmentOptions,
  open: boolean,
  paper: PaperOptions | null = null
): Promise<string> {
  const test = await loadTest(user, testId);
  const { orgId } = await requireCourseAccess(user, test.courseId, "edit", "Test not found.");
  if (test.questions.length === 0) throw new UserFacingError("This test has no questions yet.");
  const modes = await getDeliveryModes(orgId, test.courseId);
  if (paper && modes === "online") throw new UserFacingError("Paper exams are turned off for this course (Settings).");
  if (!paper && modes === "paper") throw new UserFacingError("Online exams are turned off for this course (Settings).");
  if (paper) {
    const problem = paperProblem(test.questions, paper.idCharset);
    if (problem) throw new UserFacingError(problem);
  } else {
    checkOptions(options);
  }
  // Who may sign in is decided now and kept with the assignment, so later settings changes
  // never lock students out of an exam in progress.
  const students = await getStudentSettings(orgId, test.courseId);
  const identity = paper ? "name_and_id" : options.identity;
  if (!paper && students.identityLocked && identity !== students.identity) {
    throw new UserFacingError("Your organization sets how students identify themselves; it can't be changed for one exam.");
  }
  if (!paper) identityFields(identity, students); // throws if school sign-in isn't set up

  const db = adminDb();
  const ref = db.collection(ASSIGNMENTS).doc();
  const now = new Date().toISOString();

  // Frozen copy of the questions first; nothing points at it until the assignment exists.
  const writer = db.bulkWriter();
  // Images are copied too, so changing the test's images later never changes this exam.
  const frozen = await copyImagesForAssignment(ref.id, test.questions);
  frozen.forEach((q: QuestionData, position) => writer.set(ref.collection(QUESTIONS).doc(q.id), { ...q, position }));
  await writer.close();

  const base = {
    ...options,
    // Several attempts only for online practice; exams and paper always have one.
    maxAttempts: !paper && options.mode === "practice" ? options.maxAttempts : 1,
    identity,
    ...identityFields(identity, students),
    orgId,
    courseId: test.courseId,
    testId: test.id,
    testVersion: test.version,
    questionCount: test.questions.length,
    totalPoints: totalPoints(test.questions),
    resultsReleased: false,
    createdBy: user.uid,
    createdAt: now,
    updatedAt: now,
  };

  if (paper) {
    // No join code: a paper assignment can't be reached online.
    await ref.create({
      ...base,
      delivery: "paper",
      paper: { ...paper, seed: randomBytes(9).toString("base64url") },
      status: "open",
      opensAt: null,
      closesAt: null,
      timeLimitMinutes: null,
    });
    return ref.id;
  }

  const status: AssignmentStatus = open ? "open" : "draft";
  for (let attempt = 0; ; attempt++) {
    const joinCode = makeJoinCode((n) => randomInt(n));
    const batch = db.batch();
    // create() fails if the code is taken, which fails the whole batch.
    batch.create(db.collection(JOIN_CODES).doc(joinCode), { assignmentId: ref.id, createdAt: now });
    batch.create(ref, { ...base, delivery: "online", status, joinCode });
    try {
      await batch.commit();
      return ref.id;
    } catch (error) {
      const taken = (error as { code?: number }).code === 6; // ALREADY_EXISTS
      if (!taken || attempt >= 4) {
        await db.recursiveDelete(ref);
        await deleteAssignmentImages(ref.id);
        throw error;
      }
    }
  }
}

export async function listAssignments(user: AuthedUser, courseId?: string): Promise<AssignmentSummary[]> {
  const { courses } = await listViewableCourses(user.uid);
  const editable = new Map(courses.map((c) => [c.doc.id, c.access.edit]));
  const ids = courseId ? (editable.has(courseId) ? [courseId] : []) : [...editable.keys()];
  const snaps = await Promise.all(
    Array.from({ length: Math.ceil(ids.length / IN_LIMIT) }, (_, i) =>
      adminDb().collection(ASSIGNMENTS).where("courseId", "in", ids.slice(i * IN_LIMIT, (i + 1) * IN_LIMIT)).get()
    )
  );
  const docs = snaps.flatMap((s) => s.docs);
  const counts = await Promise.all(docs.map((d) => countAttempts(d.ref)));
  return docs
    .map((d, i) => toSummary(d.id, d.data(), editable.get(d.get("courseId")) ?? false, counts[i]))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getAssignment(user: AuthedUser, id: string): Promise<AssignmentSummary> {
  const { snap, canEdit } = await getAccessible(user, id);
  return toSummary(snap.id, snap.data()!, canEdit, await countAttempts(snap.ref));
}

export async function updateAssignment(
  user: AuthedUser,
  id: string,
  patch: Partial<AssignmentOptions> & { status?: AssignmentStatus }
): Promise<AssignmentSummary> {
  const { ref, snap } = await requireEditable(user, id);
  const current = snap.data()!;
  // Paper exams only have a title to change: their versions and sheets may already be printed.
  if (current.delivery === "paper") patch = patch.title === undefined ? {} : { title: patch.title };
  let identityPatch: ReturnType<typeof identityFields> | null = null;
  const currentIdentity = identityOf(current.identity);
  if (patch.identity !== undefined && patch.identity !== currentIdentity) {
    // Attempts are keyed by how students identified themselves; switching mid-exam would split them.
    if ((await countAttempts(ref)).started > 0) {
      throw new UserFacingError("Students have already started, so how they identify themselves can't change now.");
    }
    const students = await getStudentSettings(current.orgId, current.courseId);
    if (students.identityLocked && patch.identity !== students.identity) {
      throw new UserFacingError("Your organization sets how students identify themselves; it can't be changed for one exam.");
    }
    identityPatch = identityFields(patch.identity, students);
  }
  const merged = {
    opensAt: patch.opensAt !== undefined ? patch.opensAt : current.opensAt ?? null,
    closesAt: patch.closesAt !== undefined ? patch.closesAt : current.closesAt ?? null,
    timeLimitMinutes: patch.timeLimitMinutes !== undefined ? patch.timeLimitMinutes : current.timeLimitMinutes ?? null,
  };
  checkOptions(merged);
  if ((patch.mode ?? modeOf(current.mode)) !== "practice" && current.delivery !== "paper") patch = { ...patch, maxAttempts: 1 };
  const update = { ...patch, ...(identityPatch ?? {}), updatedAt: new Date().toISOString() };
  await ref.update(update);
  return toSummary(id, { ...current, ...update }, true, await countAttempts(ref));
}

/** Deletes the assignment with all its questions and every student attempt. */
export async function deleteAssignment(user: AuthedUser, id: string): Promise<void> {
  const { ref, snap } = await requireEditable(user, id);
  const db = adminDb();
  await db.recursiveDelete(ref);
  if (snap.get("delivery") === "paper") await deleteAssignmentScans(id);
  await deleteAssignmentImages(id);
  const joinCode = snap.get("joinCode");
  if (joinCode) await db.collection(JOIN_CODES).doc(joinCode).delete();
}
