import { describe, expect, it } from "vitest";
import { cleanSuggestion, suggestionTotal } from "@/lib/ai-grading";

const rubric = [
  { id: "r1", description: "Idea", points: 2 },
  { id: "r2", description: "Detail", points: 1 },
];

describe("AI grading suggestions", () => {
  it("keeps points within each rubric line, in halves, and fills in missing lines with 0", () => {
    const s = cleanSuggestion(
      { key: "A1", criteria: [{ id: "r1", points: 7, reason: "  Covers   it. " }, { id: "zz", points: 1 }], comment: " Nice " },
      rubric,
      "m",
      "t"
    );
    expect(s).toEqual({ criteria: { r1: 2, r2: 0 }, reasons: { r1: "Covers it.", r2: "" }, comment: "Nice", model: "m", at: "t" });
    expect(suggestionTotal(s)).toBe(2);
    expect(cleanSuggestion({ criteria: [{ id: "r1", points: 1.3 }, { id: "r2", points: -4 }] }, rubric, "m", "t").criteria).toEqual({ r1: 1.5, r2: 0 });
    expect(cleanSuggestion(undefined, rubric, "m", "t").criteria).toEqual({ r1: 0, r2: 0 });
  });
});
