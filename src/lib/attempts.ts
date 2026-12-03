import type { AttemptGrade } from "./grading";

/**
 * Multiple attempts (practice assignments only). Exams always allow one attempt.
 *   assignment.maxAttempts: number | null (null = unlimited; missing = 1)
 *   assignment.attemptScoring: "highest" | "last" | "average"
 * Attempt 1 keeps the id it always had; attempt n is "<first id>-n" and points back to the first
 * (baseAttemptId), which also holds latestAttempt and extraAttempts (from "Give another attempt").
 */

export type AttemptScoring = "highest" | "last" | "average";

export const ATTEMPT_CHOICES: (number | null)[] = [1, 2, 3, 5, null];
export const SCORING_LABELS: Record<AttemptScoring, string> = { highest: "Highest", last: "Last", average: "Average" };

export const scoringOf = (value: unknown): AttemptScoring => (value === "last" || value === "average" ? value : "highest");

/** How many attempts a student may make (Infinity = unlimited). */
export function allowedAttempts(assignment: { mode?: unknown; maxAttempts?: unknown }, extra = 0): number {
  if (assignment.mode !== "practice") return 1;
  if (assignment.maxAttempts === null) return Infinity;
  const max = typeof assignment.maxAttempts === "number" && assignment.maxAttempts >= 1 ? Math.floor(assignment.maxAttempts) : 1;
  return max + Math.max(0, Math.floor(extra));
}

export const nthAttemptId = (firstId: string, n: number) => (n <= 1 ? firstId : `${firstId}-${n}`);

/** "Attempt 2 of 3" / "Attempt 4" (unlimited). */
export const attemptLabel = (n: number, allowed: number) => (Number.isFinite(allowed) ? `Attempt ${n} of ${allowed}` : `Attempt ${n}`);

export interface ScoredAttempt {
  attemptNumber: number;
  status: "in_progress" | "submitted";
  grade: AttemptGrade | null;
}

/**
 * The attempt whose score counts: among submitted ones, the highest (first of equals), the last,
 * or, for "average", the last one carrying the average score. With nothing submitted yet, the
 * latest attempt (in progress).
 */
export function countingAttempt<T extends ScoredAttempt>(attempts: T[], scoring: AttemptScoring): T {
  const ordered = [...attempts].sort((a, b) => a.attemptNumber - b.attemptNumber);
  const done = ordered.filter((a) => a.status === "submitted" && a.grade);
  if (!done.length) return ordered[ordered.length - 1];
  const share = (a: T) => (a.grade!.possible ? a.grade!.earned / a.grade!.possible : 0);
  if (scoring === "last") return done[done.length - 1];
  if (scoring === "highest") return done.reduce((best, a) => (share(a) > share(best) ? a : best));
  const last = done[done.length - 1];
  const earned = Math.round((done.reduce((s, a) => s + a.grade!.earned, 0) / done.length) * 100) / 100;
  return { ...last, grade: { ...last.grade!, earned, pending: done.reduce((s, a) => s + (a.grade!.pending ?? 0), 0) || undefined } };
}
