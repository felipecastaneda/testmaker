import { isOpen, pointsOf } from "./question-utils";
import type { AssignmentAvailability, QuestionData, ResultsRelease } from "./types";

export interface QuestionGrade {
  correct: boolean;
  /** Points earned for this question (choice: 0 or full; open: what the professor gave). */
  points: number;
  /** Open questions only: waiting for the professor, or graded. */
  status?: "pending" | "graded";
  /** Open questions: the professor's comment to the student. */
  comment?: string;
  /** Open questions: points per rubric line. */
  criteria?: Record<string, number>;
}

export interface AttemptGrade {
  earned: number;
  possible: number;
  perQuestion: Record<string, QuestionGrade>;
  /** Open questions still to grade (missing = 0). The score is final only at 0. */
  pending?: number;
}

/** A professor's grade for one written answer: points per rubric line, plus an optional comment. */
export interface ManualGrade {
  criteria: Record<string, number>;
  points: number;
  comment?: string;
  gradedBy?: string;
  gradedAt?: string;
}

/**
 * Grade answers against the answer key. `answers` maps question id → chosen option text (or the
 * written answer for open questions). `accepted` (from a regrade) can list extra correct options,
 * or "*" for full credit. Open questions take the professor's grade from `manual`, and are
 * pending until there is one.
 */
export function gradeAttempt(
  questions: (QuestionData & { accepted?: string[] })[],
  answers: Record<string, string | undefined>,
  manual: Record<string, ManualGrade> = {}
): AttemptGrade {
  const perQuestion: Record<string, QuestionGrade> = {};
  let earned = 0;
  let possible = 0;
  let pending = 0;
  for (const q of questions) {
    const value = pointsOf(q);
    const accepted = q.accepted ?? [];
    possible += value;
    if (isOpen(q)) {
      const m = manual[q.id];
      if (accepted.includes("*")) {
        perQuestion[q.id] = { correct: true, points: value, status: "graded" };
        earned += value;
      } else if (m) {
        const points = Math.max(0, Math.min(value, m.points));
        perQuestion[q.id] = { correct: points >= value, points, status: "graded", criteria: m.criteria, ...(m.comment ? { comment: m.comment } : {}) };
        earned += points;
      } else {
        perQuestion[q.id] = { correct: false, points: 0, status: "pending" };
        pending++;
      }
      continue;
    }
    const answer = answers[q.id];
    const correct = accepted.includes("*") || (answer !== undefined && (answer === q.correctAnswer || accepted.includes(answer)));
    const points = correct ? value : 0;
    perQuestion[q.id] = { correct, points };
    earned += points;
  }
  return { earned, possible, perQuestion, ...(pending ? { pending } : {}) };
}

export function percentage(earned: number, possible: number): number {
  return possible === 0 ? 0 : Math.round((earned / possible) * 100);
}

/** Whether students may see their results right now. */
export function resultsVisible(
  a: { resultsRelease: ResultsRelease; resultsReleased: boolean },
  availability: AssignmentAvailability
): boolean {
  if (a.resultsRelease === "immediately") return true;
  if (a.resultsRelease === "after_close") return availability === "closed" || a.resultsReleased;
  return a.resultsReleased;
}

export type StudentResult =
  | { released: false; message: string }
  | {
      released: true;
      earned: number;
      possible: number;
      percentage: number;
      /** Written answers the professor hasn't graded yet: the score isn't final. */
      pending: number;
      questions: {
        id: string;
        question: string;
        points: number;
        earned: number;
        correct: boolean;
        yourAnswer: string | null;
        /** Written-answer question. */
        open?: boolean;
        /** Open question not graded yet. */
        pending?: boolean;
        comment?: string;
        /** Open questions, once graded: points per rubric line. */
        criteria?: { description: string; points: number; earned: number }[];
        /** Only when the assignment shows correct answers. */
        correctAnswer?: string;
        explanation?: string;
      }[];
    };

/**
 * What a student may see after submitting, given the assignment's rules. Never includes
 * correct answers or explanations unless results are released AND showCorrectAnswers is on.
 */
export function studentResult(
  a: { resultsRelease: ResultsRelease; resultsReleased: boolean; showCorrectAnswers: boolean },
  availability: AssignmentAvailability,
  orderedQuestions: QuestionData[],
  answers: Record<string, string | undefined>,
  grade: AttemptGrade
): StudentResult {
  if (!resultsVisible(a, availability)) {
    return {
      released: false,
      message:
        a.resultsRelease === "after_close"
          ? "Your answers were submitted. Results will be available when the exam closes."
          : "Your answers were submitted. Your professor will release the results.",
    };
  }
  return {
    released: true,
    earned: grade.earned,
    possible: grade.possible,
    percentage: percentage(grade.earned, grade.possible),
    pending: grade.pending ?? 0,
    questions: orderedQuestions.map((q) => {
      const g = grade.perQuestion[q.id] ?? { correct: false, points: 0 };
      const item: Extract<StudentResult, { released: true }>["questions"][number] = {
        id: q.id,
        question: q.question,
        points: pointsOf(q),
        earned: g.points,
        correct: g.correct,
        yourAnswer: answers[q.id] ?? null,
      };
      if (isOpen(q)) {
        item.open = true;
        if (g.status === "pending") item.pending = true;
        if (g.comment) item.comment = g.comment;
        if (g.status === "graded" && q.rubric?.length) {
          item.criteria = q.rubric.map((c) => ({ description: c.description, points: c.points, earned: g.criteria?.[c.id] ?? 0 }));
        }
      }
      if (a.showCorrectAnswers) {
        item.correctAnswer = q.correctAnswer;
        if (q.explanation) item.explanation = q.explanation;
      }
      return item;
    }),
  };
}

/** The attempt's deadline: the earlier of the closing time and start + time limit (null = none). */
export function attemptDeadline(startedAt: Date, closesAt: string | null, timeLimitMinutes: number | null): string | null {
  const limits: number[] = [];
  if (closesAt) limits.push(Date.parse(closesAt));
  if (timeLimitMinutes) limits.push(startedAt.getTime() + timeLimitMinutes * 60_000);
  return limits.length ? new Date(Math.min(...limits)).toISOString() : null;
}

/** "Ana María  Pérez " → "Ana María Pérez"; student IDs compare case- and space-insensitively. */
export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

export function studentKeyOf(studentId: string): string {
  return studentId.replace(/\s+/g, "").toLowerCase();
}
