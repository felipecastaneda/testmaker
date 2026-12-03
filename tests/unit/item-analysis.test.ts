import { describe, expect, it } from "vitest";
import type { GradebookAttempt, GradebookQuestion } from "@/lib/gradebook";
import { gradeAttempt } from "@/lib/grading";
import { analyzeItems, MIN_FOR_STATS } from "@/lib/item-analysis";
import type { QuestionData } from "@/lib/types";

// Q1 separates students well; Q2's key looks wrong (strong students pick "B2"); Q3 everyone gets.
const keys: QuestionData[] = [
  { id: "q1", question: "Q1", correctAnswer: "A1", distractors: ["B1", "C1", "D1"] },
  { id: "q2", question: "Q2", correctAnswer: "A2", distractors: ["B2", "C2", "D2"] },
  { id: "q3", question: "Q3", correctAnswer: "A3", distractors: ["B3", "C3", "D3"] },
  { id: "q4", question: "Q4", correctAnswer: "A4", distractors: ["B4", "C4", "D4"] },
];
const questions: GradebookQuestion[] = keys.map((q) => ({
  id: q.id,
  question: q.question,
  correctAnswer: q.correctAnswer,
  options: [q.correctAnswer, ...q.distractors],
  points: 1,
  accepted: [],
}));

function attempt(i: number, answers: Record<string, string>, status: GradebookAttempt["status"] = "submitted"): GradebookAttempt {
  return {
    id: `a${i}`,
    studentName: `S${i}`,
    studentId: `S${i}`,
    status,
    startedAt: "",
    submittedAt: status === "submitted" ? "x" : null,
    submittedBy: "student",
    deadline: null,
    extended: false,
    answers,
    grade: gradeAttempt(keys, answers),
    focusLosses: 0,
    tries: {},
    aiSuggestions: {},
    attemptNumber: 1,
    baseId: `a${i}`,
    extraAttempts: 0,
    email: null,
    source: "online",
    variant: null,
    entry: null,
    hasScan: false,
  };
}

// 12 students: the first 6 are strong (Q1 and Q4 right), the last 6 weak.
const attempts = Array.from({ length: 12 }, (_, i) => {
  const strong = i < 6;
  return attempt(i, {
    q1: strong ? "A1" : i % 2 ? "B1" : "C1",
    q2: strong ? "B2" : "A2",
    q3: "A3",
    q4: strong ? "A4" : "B4",
  });
});

describe("item analysis", () => {
  const { items, exam } = analyzeItems(questions, [...attempts, attempt(99, { q1: "A1" }, "in_progress")]);
  const byId = Object.fromEntries(items.map((s) => [s.questionId, s]));

  it("counts only submitted attempts and measures difficulty", () => {
    expect(exam.n).toBe(12);
    expect(byId.q1.difficulty).toBe(0.5);
    expect(byId.q3.difficulty).toBe(1);
  });

  it("measures discrimination between top and bottom groups", () => {
    expect(byId.q1.discrimination).toBe(1);
    expect(byId.q3.discrimination).toBe(0);
    expect(byId.q2.discrimination).toBeLessThan(0);
  });

  it("flags a likely wrong key, an easy question and unused options", () => {
    expect(byId.q2.flags).toEqual(expect.arrayContaining(["negative_discrimination", "distractor_beats_key"]));
    expect(byId.q3.flags).toEqual(expect.arrayContaining(["very_easy", "unused_distractor"]));
    expect(byId.q1.flags).not.toContain("negative_discrimination");
    const q1Choices = Object.fromEntries(byId.q1.choices.map((c) => [c.option, c]));
    expect(q1Choices.A1).toMatchObject({ isKey: true, count: 6 });
    expect(q1Choices.D1.count).toBe(0);
  });

  it("summarises the exam with mean, median and KR-20", () => {
    // Strong students score 75%, weak ones 50%.
    expect(exam.meanPercent).toBe(63);
    expect(exam.medianPercent).toBe(63);
    expect(exam.reliability).not.toBeNull();
  });

  it("holds back discrimination and its flags with few students", () => {
    const few = analyzeItems(questions, attempts.slice(0, MIN_FOR_STATS - 1));
    expect(few.items.every((s) => s.discrimination === null)).toBe(true);
    expect(few.exam.reliability).toBeNull();
    expect(few.items.flatMap((s) => s.flags)).not.toContain("negative_discrimination");
  });

  it("doesn't flag a question everyone got full credit for", () => {
    const fixed = analyzeItems(
      questions.map((q) => (q.id === "q2" ? { ...q, accepted: ["*"] } : q)),
      attempts.map((a) => ({ ...a, grade: gradeAttempt(keys.map((k) => (k.id === "q2" ? { ...k, accepted: ["*"] } : k)), a.answers) }))
    );
    expect(fixed.items.find((s) => s.questionId === "q2")!.flags).toEqual([]);
  });
});
