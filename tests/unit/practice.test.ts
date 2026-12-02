import { describe, expect, it } from "vitest";
import { applyTry, EMPTY_PRACTICE, feedbackFor, isRight, modeOf, totalTries } from "@/lib/practice";

const q = { correctAnswer: "Mitochondria", explanation: "It makes ATP.", accepted: [] as string[] };

describe("practice mode", () => {
  it("treats anything but 'practice' as an exam", () => {
    expect(modeOf("practice")).toBe("practice");
    expect(modeOf(undefined)).toBe("exam");
    expect(modeOf("x")).toBe("exam");
  });

  it("counts regrade-accepted options as right", () => {
    expect(isRight(q, "Mitochondria")).toBe(true);
    expect(isRight(q, "Nucleus")).toBe(false);
    expect(isRight({ ...q, accepted: ["Nucleus"] }, "Nucleus")).toBe(true);
    expect(isRight({ ...q, accepted: ["*"] }, "Anything")).toBe(true);
  });

  it("retries until right, never counting the same wrong option twice, then locks", () => {
    let s = applyTry(EMPTY_PRACTICE, false, "Nucleus");
    expect(s).toEqual({ tries: 1, solved: false, revealed: false, wrong: ["Nucleus"] });
    expect(applyTry(s, false, "Nucleus")).toBe(s);
    s = applyTry(s, true, "Mitochondria");
    expect(s).toMatchObject({ tries: 2, solved: true });
    expect(applyTry(s, false, "Ribosome")).toBe(s);
  });

  it("never reveals the answer before the question is over", () => {
    expect(feedbackFor(q, EMPTY_PRACTICE, true)).toBeNull();
    const wrong = feedbackFor(q, applyTry(EMPTY_PRACTICE, false, "Nucleus"), true)!;
    expect(wrong).toEqual({ status: "wrong", tries: 1, wrong: ["Nucleus"] });
    const solved = feedbackFor(q, applyTry(EMPTY_PRACTICE, true, "Mitochondria"), true)!;
    expect(solved).toMatchObject({ status: "solved", correctAnswer: "Mitochondria", explanation: "It makes ATP." });
    // Explanations only when the professor shows them.
    expect(feedbackFor(q, applyTry(EMPTY_PRACTICE, true, "Mitochondria"), false)).not.toHaveProperty("explanation");
    const revealed = feedbackFor(q, { ...applyTry(EMPTY_PRACTICE, false, "Nucleus"), revealed: true }, true)!;
    expect(revealed).toMatchObject({ status: "revealed", correctAnswer: "Mitochondria" });
  });

  it("adds up tries", () => {
    expect(totalTries(undefined)).toBe(0);
    expect(totalTries({ a: { ...EMPTY_PRACTICE, tries: 2 }, b: { ...EMPTY_PRACTICE, tries: 1 } })).toBe(3);
  });
});
