import type { QuestionData } from "./types";

/**
 * Practice mode: students check each answer, retry until it's right, and see the explanation.
 * The first try is the graded answer (attempt.answers); this tracks the rest per question:
 *   attempt.practice[qid] = { tries, solved, revealed, wrong: [options] }
 * Pure, so the server and tests agree on what a student may see.
 */

export type AssignmentMode = "exam" | "practice";

export const modeOf = (value: unknown): AssignmentMode => (value === "practice" ? "practice" : "exam");

export interface PracticeState {
  tries: number;
  /** Got it right (on some try). */
  solved: boolean;
  /** Gave up and asked to see the answer. */
  revealed: boolean;
  /** Options already tried and wrong. */
  wrong: string[];
}

/** What the student's browser gets for one question. The correct answer only once it's over. */
export interface PracticeFeedback {
  status: "wrong" | "solved" | "revealed";
  tries: number;
  wrong: string[];
  /** Only when solved or revealed. */
  correctAnswer?: string;
  /** Only when solved or revealed, and the professor shows explanations. */
  explanation?: string;
}

export const EMPTY_PRACTICE: PracticeState = { tries: 0, solved: false, revealed: false, wrong: [] };

/** Right per the answer key, including options accepted in a regrade ("*" = everything). */
export function isRight(q: Pick<QuestionData, "correctAnswer"> & { accepted?: string[] }, option: string): boolean {
  const accepted = q.accepted ?? [];
  return option === q.correctAnswer || accepted.includes("*") || accepted.includes(option);
}

/** Apply one try. Returns the new state (unchanged once the question is over, or for an option already tried). */
export function applyTry(state: PracticeState, right: boolean, option: string): PracticeState {
  if (state.solved || state.revealed || state.wrong.includes(option)) return state;
  return right
    ? { ...state, tries: state.tries + 1, solved: true }
    : { ...state, tries: state.tries + 1, wrong: [...state.wrong, option] };
}

export function feedbackFor(
  q: Pick<QuestionData, "correctAnswer" | "explanation">,
  state: PracticeState,
  showAnswers: boolean
): PracticeFeedback | null {
  if (state.tries === 0 && !state.revealed) return null;
  const over = state.solved || state.revealed;
  return {
    status: state.solved ? "solved" : state.revealed ? "revealed" : "wrong",
    tries: state.tries,
    wrong: state.wrong,
    ...(over && (state.solved || showAnswers) ? { correctAnswer: q.correctAnswer } : {}),
    ...(over && showAnswers && q.explanation ? { explanation: q.explanation } : {}),
  };
}

/** Total tries on an attempt (for the gradebook CSV). */
export function totalTries(practice: Record<string, PracticeState> | undefined): number {
  return Object.values(practice ?? {}).reduce((sum, s) => sum + (s?.tries ?? 0), 0);
}
