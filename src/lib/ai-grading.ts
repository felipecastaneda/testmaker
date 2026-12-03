import type { RubricCriterion } from "./types";

/**
 * AI grading suggestions for written answers (step 5, part 4). A suggestion is never a grade:
 * the professor accepts or changes it. Stored per attempt, for professors only:
 *   attempt.aiSuggestion[qid] = { criteria, reasons, comment, model, at }
 */

export interface AiSuggestion {
  /** Points per rubric line, within 0…that line's points, in halves. */
  criteria: Record<string, number>;
  /** One short reason per rubric line. */
  reasons: Record<string, string>;
  /** A suggested comment for the student. */
  comment: string;
  model: string;
  at: string;
}

/** Answers sent to the AI per request, and per suggest click. */
export const SUGGEST_BATCH = 8;
export const SUGGEST_MAX_PER_CLICK = 40;
/** Answers a professor can have suggested per day (cost guard). */
export const SUGGEST_DAILY_LIMIT = 400;

export interface RawSuggestion {
  key?: string;
  criteria?: { id?: string; points?: number; reason?: string }[];
  comment?: string;
}

/** Clamp what the model returned to the rubric: unknown lines dropped, missing lines get 0. */
export function cleanSuggestion(raw: RawSuggestion | undefined, rubric: RubricCriterion[], model: string, at: string): AiSuggestion {
  const criteria: Record<string, number> = {};
  const reasons: Record<string, string> = {};
  for (const c of rubric) {
    const found = raw?.criteria?.find((x) => x?.id === c.id);
    const points = Number(found?.points);
    criteria[c.id] = Number.isFinite(points) ? Math.round(Math.min(c.points, Math.max(0, points)) * 2) / 2 : 0;
    reasons[c.id] = (found?.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  }
  return { criteria, reasons, comment: (raw?.comment ?? "").replace(/\s+/g, " ").trim().slice(0, 400), model, at };
}

export const suggestionTotal = (s: Pick<AiSuggestion, "criteria">) => Object.values(s.criteria).reduce((a, b) => a + b, 0);
