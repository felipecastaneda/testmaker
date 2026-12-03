import { describe, expect, it } from "vitest";
import { figureQuestionLimit, figuresForChunk, limitFigureQuestions, MAX_FIGURES, pagesInChunk, selectFigures, type FigureCandidate } from "@/lib/figures";

const c = (page: number, hash: string, extra: Partial<FigureCandidate> = {}): FigureCandidate => ({ page, top: 100, pageShare: 0.2, width: 400, height: 300, hash, ...extra });

describe("picking figures", () => {
  it("drops logos repeated on 3+ pages, backgrounds, icons and duplicates; keeps reading order", () => {
    const candidates = [
      c(1, "logo"), c(2, "logo"), c(3, "logo"), // logo on every slide
      c(2, "wood", { pageShare: 0.95 }), // background
      c(3, "icon", { width: 60, height: 60 }), // icon
      c(3, "lenses", { top: 500 }),
      c(3, "glare", { top: 200 }),
      c(4, "glare"), // the same picture again
      c(2, "night"),
    ];
    expect(selectFigures(candidates).map((i) => candidates[i].hash)).toEqual(["night", "glare", "lenses"]);
  });

  it("keeps at most MAX_FIGURES", () => {
    const many = Array.from({ length: 30 }, (_, i) => c(i + 1, `h${i}`));
    expect(selectFigures(many)).toHaveLength(MAX_FIGURES);
  });
});

describe("figures and text chunks", () => {
  const chunk = "--- Slide 2 ---\nAlpi Clear...\n\n--- Slide 3 ---\nAlpi Blue...";
  it("finds the pages a chunk covers and the figures on them", () => {
    expect([...pagesInChunk(chunk)]).toEqual([2, 3]);
    expect([...pagesInChunk("--- Page 7 ---\ntext")]).toEqual([7]);
    const figures = [{ id: "f1", page: 1 }, { id: "f2", page: 3 }, { id: "f3", page: 9 }];
    expect(figuresForChunk(figures, chunk)).toEqual([{ id: "f2", page: 3 }]);
  });
});

describe("how many questions use figures", () => {
  it("about a third, at least one when there are figures", () => {
    expect(figureQuestionLimit(10, 5)).toBe(3);
    expect(figureQuestionLimit(2, 5)).toBe(1);
    expect(figureQuestionLimit(10, 1)).toBe(1);
    expect(figureQuestionLimit(10, 0)).toBe(0);
  });

  it("keeps one question per figure and about a third overall, dropping the rest that need one", () => {
    const qs = [
      { id: "a", figure: { id: "f1" } },
      { id: "b", figure: { id: "f1" } }, // same figure again
      { id: "c" },
      { id: "d", figure: { id: "f2" } },
      { id: "e", figure: { id: "f3" } }, // over the limit for 6 questions (2)
      { id: "f" },
    ];
    expect(limitFigureQuestions(qs, 6).map((q) => q.id)).toEqual(["a", "c", "d", "f"]);
  });
});

describe("normalizing figure references", () => {
  it("keeps known figure ids once, with a description", async () => {
    const { normalizeGeneratedQuestions } = await import("@/ai/normalize");
    const base = { type: "multiple_choice", correctAnswer: "Alpi Photo", distractors: ["Alpi Blue", "Alpi Clear"] };
    const out = normalizeGeneratedQuestions(
      [
        { ...base, question: "¿Qué lente muestra la imagen?", figureId: "f2", figureDescription: "  Cinco lentes  del más claro al más oscuro " },
        { ...base, question: "¿Y esta otra imagen?", figureId: "f2" },
        { ...base, question: "¿Y una figura inventada?", figureId: "f9" },
      ],
      { sourceText: "", count: 5, questionTypes: ["multiple_choice"], difficulty: "mixed", figureIds: ["f1", "f2"] }
    );
    expect(out[0].figure).toEqual({ id: "f2", alt: "Cinco lentes del más claro al más oscuro" });
    expect(out[1].figure).toBeUndefined();
    expect(out[2].figure).toBeUndefined();
  });
});

describe("giving figures to batches", () => {
  it("splits a chunk's figures between the models that share it", async () => {
    const { assignFigures } = await import("@/lib/figures");
    const chunks = ["--- Page 1 ---\na", "--- Page 2 ---\nb"];
    const batches = [
      { chunkIndex: 0, model: "gpt" },
      { chunkIndex: 0, model: "gemini" },
      { chunkIndex: 1, model: "gpt" },
    ];
    const figures = [{ id: "f1", page: 1 }, { id: "f2", page: 1 }, { id: "f3", page: 1 }, { id: "f4", page: 2 }];
    const map = assignFigures(batches, chunks, figures);
    expect(map.get(batches[0])!.map((f) => f.id)).toEqual(["f1", "f3"]);
    expect(map.get(batches[1])!.map((f) => f.id)).toEqual(["f2"]);
    expect(map.get(batches[2])!.map((f) => f.id)).toEqual(["f4"]);
  });
});
