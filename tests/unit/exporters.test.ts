import { beforeAll, describe, expect, it } from "vitest";
import { buildVariants, escapeGift, toAiken, toDocx, toGift, toPlainText, toPrintableHtml } from "@/lib/exporters";
import { extractTextFromFile } from "@/lib/document-parser";
import type { QuestionData } from "@/lib/types";
import { installXmlDom } from "./setup-dom";

beforeAll(installXmlDom);

const questions: QuestionData[] = Array.from({ length: 8 }, (_, i) => ({
  id: `q${i}`,
  question: `Question ${i}?`,
  correctAnswer: `Right ${i}`,
  distractors: [`Wrong ${i}a`, `Wrong ${i}b`, `Wrong ${i}c`],
  explanation: `Because ${i}.`,
}));
const tf: QuestionData = { id: "tf", type: "true_false", question: "The sky is blue.", correctAnswer: "True", distractors: ["False"] };

describe("buildVariants", () => {
  it("keeps version A in the current order and gives each version a valid answer key", () => {
    const variants = buildVariants(questions, 3);
    expect(variants.map((v) => v.label)).toEqual(["A", "B", "C"]);
    expect(variants[0].questions.map((q) => q.question.id)).toEqual(questions.map((q) => q.id));
    for (const v of variants) {
      expect(new Set(v.questions.map((q) => q.question.id)).size).toBe(questions.length);
      for (const vq of v.questions) expect(vq.options[vq.correctIndex]).toBe(vq.question.correctAnswer);
    }
  });

  it("produces different orders across versions and is deterministic", () => {
    const [a, b] = buildVariants(questions, 2);
    expect(b.questions.map((q) => q.question.id)).not.toEqual(a.questions.map((q) => q.question.id));
    expect(buildVariants(questions, 2)).toEqual(buildVariants(questions, 2));
  });

  it("always lists true/false options as True, False", () => {
    const [v] = buildVariants([tf], 1);
    expect(v.questions[0].options).toEqual(["True", "False"]);
    expect(v.questions[0].correctIndex).toBe(0);
  });
});

describe("text and HTML", () => {
  it("includes answers and explanations in plain text", () => {
    const text = toPlainText("Bio", buildVariants(questions.slice(0, 1), 1));
    expect(text).toMatch(/^Bio\n===\n1 questions · 1 pt\n\nQ1 \(1 pt\): Question 0\?/);
    expect(text).toMatch(/Answer: [A-D]\) Right 0/);
    expect(text).toContain("Why: Because 0.");
  });

  it("shows each question's points and the total", () => {
    const weighted = [{ ...questions[0], points: 2 }, { ...questions[1], points: 1.5 }, questions[2]];
    const [variant] = buildVariants(weighted, 1);
    const text = toPlainText("Bio", [variant]);
    expect(text).toContain("3 questions · 4.5 pts");
    expect(text).toContain("Q1 (2 pts): Question 0?");
    expect(text).toContain("Q2 (1.5 pts): Question 1?");
    expect(text).toContain("Q3 (1 pt): Question 2?");
    const html = toPrintableHtml("Bio", [variant]);
    expect(html).toContain('<span class="pts">(2 pts)</span>');
    expect(html).toContain("3 questions · 4.5 pts");
  });

  it("escapes HTML in the printable version", () => {
    const html = toPrintableHtml("<b>Quiz</b>", buildVariants([{ ...questions[0], question: "<script>x</script>" }], 1));
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;Quiz&lt;/b&gt;");
  });
});

describe("docx", () => {
  it("produces a Word file whose text round-trips through the parser", async () => {
    const blob = await toDocx("Biology & <Cells>", buildVariants([...questions.slice(0, 2), tf], 2));
    const text = await extractTextFromFile(new File([blob], "export.docx"));
    expect(text).toContain("Biology & <Cells> (Version A)");
    expect(text).toContain("Biology & <Cells> (Version B)");
    expect(text).toContain("Question 1?");
    expect(text).toContain("Answer Key — Biology & <Cells> (Version A)");
    expect(text).toMatch(/A\) True\nB\) False/);
  });
});

describe("Moodle formats", () => {
  it("escapes GIFT control characters", () => {
    expect(escapeGift("a=b ~c #d {e} f:g \\h")).toBe("a\\=b \\~c \\#d \\{e\\} f\\:g \\\\h");
  });

  it("writes GIFT multiple-choice and true/false questions with feedback", () => {
    const gift = toGift("Quiz", [questions[0], tf]);
    expect(gift).toContain("::Q1::Question 0? {\n  =Right 0\n  ~Wrong 0a\n  ~Wrong 0b\n  ~Wrong 0c\n  ####Because 0.\n}");
    expect(gift).toContain("::Q2::The sky is blue. {TRUE}");
  });

  it("writes Aiken with a correct answer letter", () => {
    const aiken = toAiken([questions[0], tf]);
    const blocks = aiken.trim().split("\n\n");
    expect(blocks).toHaveLength(2);
    const [first] = blocks;
    const letter = first.match(/ANSWER: ([A-D])/)![1];
    expect(first).toContain(`${letter}. Right 0`);
    expect(blocks[1]).toBe("The sky is blue.\nA. True\nB. False\nANSWER: A");
  });
});

describe("open questions in exports", () => {
  const essay = {
    id: "e1",
    type: "essay" as const,
    question: "Explain respiration.",
    correctAnswer: "Mitochondria make ATP from glucose.",
    distractors: [],
    points: 3,
    rubric: [
      { id: "r1", description: "Names ATP", points: 2 },
      { id: "r2", description: "Mentions mitochondria", points: 1 },
    ],
  };
  const mc = { id: "m1", question: "Powerhouse?", correctAnswer: "Mitochondria", distractors: ["Nucleus", "Ribosome"] };

  it("leaves writing space and puts the model answer and rubric in the key", async () => {
    const { buildVariants, toPlainText, toPrintableHtml, buildDocxDocumentXml } = await import("@/lib/exporters");
    const variants = buildVariants([essay, mc], 1);
    expect(variants[0].questions[0].options).toEqual([]);
    const text = toPlainText("T", variants);
    expect(text).toContain("Q1 (3 pts, Essay): Explain respiration.");
    expect(text).toContain("Model answer: Mitochondria make ATP from glucose.");
    expect(text).toContain("Rubric: Names ATP (2 pts); Mentions mitochondria (1 pt)");
    const html = toPrintableHtml("T", variants);
    expect(html.match(/class="line"/g)).toHaveLength(10);
    expect(html).toContain("<em>Essay</em>");
    expect(buildDocxDocumentXml("T", variants)).toContain("Rubric: Names ATP (2 pts)");
  });

  it("exports essays to GIFT and skips them in Aiken", async () => {
    const { toAiken, toGift } = await import("@/lib/exporters");
    const gift = toGift("T", [essay, mc]);
    expect(gift).toContain(String.raw`::Q1::Explain respiration. {####Model answer\: Mitochondria make ATP from glucose. Rubric\: Names ATP (2 pts); Mentions mitochondria (1 pt)}`);
    const aiken = toAiken([essay, mc]);
    expect(aiken).not.toContain("Explain respiration");
    expect(aiken).toContain("Powerhouse?");
  });
});

describe("question images in exports", () => {
  const image = { id: "img-12345678", path: "question-images/t1/img-12345678.png", url: "https://firebasestorage.googleapis.com/v0/b/b/o/x.png?alt=media&token=t", contentType: "image/png", width: 800, height: 400, alt: "Cell <diagram>" };
  const withImage = { id: "q1", question: "Which part is B?", correctAnswer: "Nucleus", distractors: ["Wall"], image };
  const legacy = { id: "q2", question: "Old one", correctAnswer: "A", distractors: ["B"], imageUrl: "https://example.com/old.png" };

  it("prints the image (escaped) and notes it in the key", async () => {
    const { buildVariants, toPrintableHtml, toPlainText } = await import("@/lib/exporters");
    const html = toPrintableHtml("T", buildVariants([withImage, legacy], 1));
    expect(html).toContain('<img class="qimg" src="https://firebasestorage.googleapis.com/v0/b/b/o/x.png?alt=media&amp;token=t" alt="Cell &lt;diagram&gt;">');
    expect(html).toContain('alt="Image for question 2"');
    expect(html).toContain("[Image: Cell &lt;diagram&gt;]");
    expect(toPlainText("T", buildVariants([withImage], 1))).toContain("Which part is B? [Image: Cell <diagram>]");
  });

  it("embeds pictures in Word, or notes them when they couldn't be loaded", async () => {
    const { buildDocxDocumentXml, buildVariants, docxExtent } = await import("@/lib/exporters");
    const variants = buildVariants([withImage], 1);
    const extent = docxExtent(800, 400);
    expect(extent.cx).toBeLessThanOrEqual(6 * 914400);
    expect(extent.cx / extent.cy).toBeCloseTo(2);
    const embedded = buildDocxDocumentXml("T", variants, new Map([[image.url, { rId: "rIdImg1", file: "image1.png", ...extent }]]));
    expect(embedded).toContain('<a:blip r:embed="rIdImg1"/>');
    expect(embedded).toContain('descr="Cell &lt;diagram&gt;"');
    expect(buildDocxDocumentXml("T", variants)).toContain("[Image: Cell &lt;diagram&gt;]");
  });

  it("links the image in GIFT as HTML", async () => {
    const { toGift } = await import("@/lib/exporters");
    const gift = toGift("T", [withImage]);
    expect(gift).toContain(String.raw`::Q1::[html]Which part is B?<br><img src\="https\://firebasestorage.googleapis.com`);
  });
});

describe("question image checks", () => {
  it("accepts only server-made images (our paths and links)", async () => {
    const { isQuestionImage, questionImage } = await import("@/lib/question-images");
    const good = { id: "abcdef12-3456", path: "question-images/t/abcdef12-3456.png", url: "https://store/x", contentType: "image/png", width: 10, height: 10, alt: "" };
    expect(isQuestionImage(good, ["question-images/"], ["https://store/"])).toBe(true);
    expect(isQuestionImage({ ...good, url: "https://evil.example/x" }, ["question-images/"], ["https://store/"])).toBe(false);
    expect(isQuestionImage({ ...good, path: "question-images/../secret" }, ["question-images/"], ["https://store/"])).toBe(false);
    expect(isQuestionImage({ ...good, contentType: "image/svg+xml" }, ["question-images/"], ["https://store/"])).toBe(false);
    expect(questionImage({ imageUrl: "https://old" })).toEqual({ url: "https://old", alt: "" });
    expect(questionImage({})).toBeNull();
  });
});
