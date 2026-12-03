import type { AttemptGrade } from "./grading";
import { percentage } from "./grading";
import type { AiSuggestion } from "./ai-grading";
import type { ClassListEntry } from "./paper";
import type { AssignmentSummary, QuestionType, RubricCriterion } from "./types";
import { countingAttempt, type AttemptScoring } from "./attempts";

/** A question as the professor sees it in the gradebook (includes the key). */
export interface GradebookQuestion {
  id: string;
  question: string;
  correctAnswer: string;
  /** All answer options (correct one included). */
  options: string[];
  points: number;
  /** Regrade: extra options counted as correct, or ["*"] for full credit. */
  accepted: string[];
  /** Written-answer question (correctAnswer is the model answer; no options). */
  open?: boolean;
  type?: QuestionType;
  rubric?: RubricCriterion[];
}

export interface GradebookAttempt {
  id: string;
  studentName: string;
  studentId: string;
  status: "in_progress" | "submitted";
  startedAt: string;
  submittedAt: string | null;
  submittedBy: "student" | "deadline" | "teacher" | null;
  deadline: string | null;
  /** The professor gave extra time. */
  extended: boolean;
  answers: Record<string, string>;
  grade: AttemptGrade | null;
  /** Times the student left the exam page (informational). */
  focusLosses: number;
  /** Practice mode: tries per question (first try is graded). */
  tries: Record<string, number>;
  /** AI grading suggestions per written question (professors only; never a grade). */
  aiSuggestions: Record<string, AiSuggestion>;
  /** Signed-in students: their verified email. */
  email: string | null;
  /** Paper attempts were typed (or scanned) in by the professor. */
  source: "online" | "paper";
  /** Paper version ("A".."D"), or null online. */
  variant: string | null;
  entry: "typed" | "scan" | null;
  /** A scanned sheet image is stored with this attempt. */
  hasScan: boolean;
  /** Several attempts (practice): 1, 2, … and the id of the student's first attempt. */
  attemptNumber: number;
  baseId: string;
  /** Extra attempts given with "Give another attempt" (stored on the first attempt). */
  extraAttempts: number;
  /** Rows in `attempts` only: every attempt of this student, oldest first. */
  history?: AttemptHistoryEntry[];
}

export interface AttemptHistoryEntry {
  id: string;
  attemptNumber: number;
  status: "in_progress" | "submitted";
  submittedAt: string | null;
  earned: number | null;
  possible: number | null;
}

export interface GradebookView {
  assignment: AssignmentSummary;
  questions: GradebookQuestion[];
  /** One row per student: the attempt whose score counts (see studentRows). */
  attempts: GradebookAttempt[];
  /** Every attempt, retries included (grading written answers works per attempt). */
  allAttempts: GradebookAttempt[];
  /** Paper exams: the optional class list (empty when none). */
  classList: ClassListEntry[];
  /** The organization allows AI grading suggestions. */
  aiGrading: boolean;
}

/**
 * One row per student: the attempt whose score counts (highest, last or average), carrying the
 * student's whole history. With one attempt each (exams, paper), the attempts as they are.
 */
export function studentRows(all: GradebookAttempt[], scoring: AttemptScoring): GradebookAttempt[] {
  const byStudent = new Map<string, GradebookAttempt[]>();
  for (const a of all) byStudent.set(a.baseId, [...(byStudent.get(a.baseId) ?? []), a]);
  return [...byStudent.values()].map((list) => {
    const ordered = [...list].sort((x, y) => x.attemptNumber - y.attemptNumber);
    const first = ordered[0];
    const counting = countingAttempt(ordered, scoring);
    const history = ordered.map((a) => ({
      id: a.id,
      attemptNumber: a.attemptNumber,
      status: a.status,
      submittedAt: a.submittedAt,
      earned: a.status === "submitted" && a.grade ? a.grade.earned : null,
      possible: a.status === "submitted" && a.grade ? a.grade.possible : null,
    }));
    return { ...counting, extraAttempts: first.extraAttempts, history };
  });
}

/** The student's attempt still in progress, if any (for extra time). */
export const attemptInProgress = (row: GradebookAttempt): string | null =>
  row.history?.find((h) => h.status === "in_progress")?.id ?? (row.status === "in_progress" ? row.id : null);

export interface QuestionStats {
  answered: number;
  correct: number;
  /** % of submitted attempts that got it right; null when nobody has submitted. */
  percentCorrect: number | null;
  /** How many submitted attempts chose each option. */
  choices: Record<string, number>;
}

/** Per-question statistics over submitted attempts (simple item analysis). */
export function questionStats(questions: GradebookQuestion[], attempts: GradebookAttempt[]): Record<string, QuestionStats> {
  const submitted = attempts.filter((a) => a.status === "submitted" && a.grade);
  const out: Record<string, QuestionStats> = {};
  for (const q of questions) {
    const choices: Record<string, number> = {};
    let answered = 0;
    let correct = 0;
    for (const a of submitted) {
      const answer = a.answers[q.id];
      if (answer !== undefined) {
        answered++;
        choices[answer] = (choices[answer] ?? 0) + 1;
      }
      if (a.grade!.perQuestion[q.id]?.correct) correct++;
    }
    out[q.id] = {
      answered,
      correct,
      percentCorrect: submitted.length ? Math.round((correct / submitted.length) * 100) : null,
      choices,
    };
  }
  return out;
}

export function averagePercent(attempts: GradebookAttempt[]): number | null {
  const graded = attempts.filter((a) => a.status === "submitted" && a.grade);
  if (!graded.length) return null;
  return Math.round(graded.reduce((sum, a) => sum + percentage(a.grade!.earned, a.grade!.possible), 0) / graded.length);
}

export function minutesTaken(a: Pick<GradebookAttempt, "startedAt" | "submittedAt">): number | null {
  if (!a.submittedAt) return null;
  return Math.max(0, Math.round((Date.parse(a.submittedAt) - Date.parse(a.startedAt)) / 60_000));
}

function csvCell(value: string | number | null): string {
  if (value === null) return "";
  const text = String(value);
  // Quote when needed; neutralise formulas so a name like "=HYPERLINK(...)" stays text in Excel.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Gradebook as CSV (one row per student). Starts with a UTF-8 BOM so Excel shows accents
 * correctly. Per-question columns hold points earned; in-progress attempts have no score.
 */
export function gradebookCsv(view: GradebookView): string {
  if (view.assignment.delivery === "paper") return paperCsv(view);
  // Signed-in students: their verified email, right after the ID.
  const withEmail = view.assignment.identity === "google" || view.assignment.identity === "sso";
  const withTries = view.assignment.mode === "practice";
  // Practice with several attempts: attempts used and every attempt's score ("60; 80; 75").
  const withAttempts = withTries && (view.assignment.maxAttempts !== 1 || view.attempts.some((a) => (a.history?.length ?? 1) > 1));
  const withPending = view.questions.some((q) => q.open);
  const header = [
    "Name",
    "Student ID",
    ...(withEmail ? ["Email"] : []),
    "Status",
    "Started",
    "Submitted",
    "Minutes",
    "Score",
    "Possible",
    "Percent",
    ...(withPending ? ["To grade"] : []),
    "Left page",
    ...(withTries ? ["Tries"] : []),
    ...(withAttempts ? ["Attempts", "Attempt scores"] : []),
    ...view.questions.map((_, i) => `Q${i + 1}`),
  ];
  const rows = [...view.attempts]
    .sort((a, b) => a.studentName.localeCompare(b.studentName))
    .map((a) => {
      const g = a.status === "submitted" ? a.grade : null;
      return [
        a.studentName,
        a.studentId,
        ...(withEmail ? [a.email] : []),
        a.status === "in_progress" ? "In progress" : a.submittedBy === "deadline" ? "Submitted (time/close)" : "Submitted",
        a.startedAt,
        a.submittedAt,
        minutesTaken(a),
        g ? g.earned : null,
        g ? g.possible : null,
        g ? percentage(g.earned, g.possible) : null,
        ...(withPending ? [g ? (g.pending ?? 0) : null] : []),
        a.focusLosses,
        ...(withTries ? [Object.values(a.tries).reduce((s, n) => s + n, 0)] : []),
        ...(withAttempts ? [a.history?.length ?? 1, attemptScores(a)] : []),
        ...view.questions.map((q) => (g ? (g.perQuestion[q.id]?.points ?? 0) : null)),
      ];
    });
  return toCsv([header, ...rows]);
}

/** Paper exams: version and how the answers were entered instead of times and page leaves. */
function paperCsv(view: GradebookView): string {
  const withPending = view.questions.some((q) => q.open);
  const header = [
    "Name",
    "Student ID",
    "Version",
    "Entered",
    "Saved",
    "Score",
    "Possible",
    "Percent",
    ...(withPending ? ["To grade"] : []),
    ...view.questions.map((_, i) => `Q${i + 1}`),
  ];
  const rows = [...view.attempts]
    .sort((a, b) => a.studentName.localeCompare(b.studentName) || a.studentId.localeCompare(b.studentId))
    .map((a) => {
      const g = a.grade;
      return [
        a.studentName,
        a.studentId,
        a.variant,
        a.entry === "scan" ? "Scanned" : "Typed",
        a.submittedAt,
        g ? g.earned : null,
        g ? g.possible : null,
        g ? percentage(g.earned, g.possible) : null,
        ...(withPending ? [g ? (g.pending ?? 0) : null] : []),
        ...view.questions.map((q) => (g ? (g.perQuestion[q.id]?.points ?? 0) : null)),
      ];
    });
  return toCsv([header, ...rows]);
}

function toCsv(rows: (string | number | null)[][]): string {
  return "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Paper exams: average % per version, to spot a version that turned out harder. */
export function versionAverages(attempts: GradebookAttempt[]): { variant: string; count: number; average: number }[] {
  const byVersion = new Map<string, GradebookAttempt[]>();
  for (const a of attempts) {
    if (!a.variant || a.status !== "submitted" || !a.grade) continue;
    byVersion.set(a.variant, [...(byVersion.get(a.variant) ?? []), a]);
  }
  return [...byVersion.entries()]
    .sort(([x], [y]) => x.localeCompare(y))
    .map(([variant, list]) => ({ variant, count: list.length, average: averagePercent(list) ?? 0 }));
}

/** Students on the class list with no answers entered yet. */
export function missingStudents(classList: ClassListEntry[], attempts: GradebookAttempt[]): ClassListEntry[] {
  const entered = new Set(attempts.map((a) => a.studentId.replace(/\s+/g, "").toUpperCase()));
  return classList.filter((e) => !entered.has(e.id));
}

/** Each attempt's percentage, oldest first ("60; 80; in progress"). */
function attemptScores(row: GradebookAttempt): string {
  return (row.history ?? [])
    .map((h) => (h.status === "in_progress" ? "in progress" : h.earned !== null && h.possible ? `${percentage(h.earned, h.possible)}` : ""))
    .join("; ");
}
