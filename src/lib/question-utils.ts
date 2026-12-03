import { seededShuffle } from "./utils";
import type { QuestionData, RubricCriterion } from "./types";

export const optionLetter = (index: number) => String.fromCharCode(65 + index);

/** Short answer or essay: the student writes the answer; the professor grades it with the rubric. */
export function isOpen(q: Pick<QuestionData, "type">): boolean {
  return q.type === "short_answer" || q.type === "essay";
}

export function isTrueFalse(q: QuestionData): boolean {
  return q.type === "true_false";
}

/**
 * The answer options for a question in display order (none for open questions). True/false questions always
 * read "True, False"; multiple-choice options are shuffled deterministically by `seed`.
 */
export function orderOptions(q: QuestionData, seed: string): string[] {
  if (isOpen(q)) return []; // written answers have no options
  if (isTrueFalse(q)) return ["True", "False"];
  return seededShuffle([q.correctAnswer, ...q.distractors], `${q.id}:${seed}`);
}

export const DEFAULT_POINTS = 1;
export const MAX_POINTS = 100;
export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 40;

export function pointsOf(q: Pick<QuestionData, "points">): number {
  return typeof q.points === "number" && Number.isFinite(q.points) && q.points >= 0 ? q.points : DEFAULT_POINTS;
}

export function totalPoints(questions: Pick<QuestionData, "points">[]): number {
  return questions.reduce((sum, q) => sum + pointsOf(q), 0);
}

/** "1 pt", "2 pts", "1.5 pts". */
export function formatPoints(points: number): string {
  const n = Number.isInteger(points) ? String(points) : String(Math.round(points * 100) / 100);
  return `${n} ${points === 1 ? "pt" : "pts"}`;
}

/**
 * Clean tags: trimmed, lower-case, single spaces, no "#", no duplicates, at most
 * `max` tags of MAX_TAG_LENGTH characters. Accepts an array or comma-separated text.
 */
export function normalizeTags(raw: unknown, max = MAX_TAGS): string[] {
  const items = typeof raw === "string" ? raw.split(",") : Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const tag = item.replace(/^#+/, "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, MAX_TAG_LENGTH).trim();
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Open questions: rubrics
// ---------------------------------------------------------------------------

export const OPEN_MAX_LENGTH = { short_answer: 500, essay: 5_000 } as const;
export const MAX_RUBRIC_CRITERIA = 8;

export const rubricTotal = (rubric: Pick<RubricCriterion, "points">[] | undefined) =>
  (rubric ?? []).reduce((sum, c) => sum + (Number.isFinite(c.points) ? c.points : 0), 0);

/** A rubric that's simply "matches the model answer", worth `points`. */
export function defaultRubric(points: number, makeId: () => string): RubricCriterion[] {
  return [{ id: makeId(), description: "Matches the model answer", points }];
}

/** Open questions are worth what their rubric adds up to (at least 0.5); choice questions keep their points. */
export function withRubricPoints<T extends Pick<QuestionData, "type" | "rubric" | "points">>(q: T): T {
  if (!isOpen(q) || !q.rubric?.length) return q;
  return { ...q, points: Math.max(0.5, rubricTotal(q.rubric)) };
}
