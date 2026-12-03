import "server-only";
import type { RawGeneratedQuestion } from "@/ai/normalize";
import type { QuestionType } from "@/lib/types";

/**
 * Deterministic stand-in for the LLM, used by the end-to-end tests
 * (TESTMAKER_FAKE_AI=1, never honoured in production). Builds questions from the
 * sentences of the chunk so the output is still tied to the document.
 */
export function fakeGenerate(
  chunk: string,
  count: number,
  types: QuestionType[],
  model: string,
  instructions?: string,
  /** Figures sent with the batch: the first question is about the first one. */
  figureIds: string[] = []
): RawGeneratedQuestion[] {
  // Echo instructions so tests can see what reached the prompt.
  const note = instructions ? ` [Instructions: ${instructions.replace(/\s+/g, " ")}]` : "";
  const sentences = chunk
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15);
  // Different models start from different sentences, like real models would ask different things.
  const offset = model.startsWith("googleai") ? Math.floor(sentences.length / 2) : 0;
  const out: RawGeneratedQuestion[] = [];
  for (let j = 0; j < count; j++) {
    const i = offset + j;
    const sentence = sentences[i % Math.max(1, sentences.length)] ?? chunk.slice(0, 80);
    const type = types[i % types.length];
    if (type === "short_answer" || type === "essay") {
      out.push({
        type,
        question: `${type === "essay" ? "Explain" : "In one sentence, describe"} (#${i + 1}): ${sentence.slice(0, 60)}`,
        correctAnswer: sentence,
        distractors: [],
        explanation: `A full answer restates the material.${note}`,
        sourceQuote: sentence,
        difficulty: "medium",
        tags: ["Cell Biology"],
        rubric:
          type === "essay"
            ? [
                { description: "States the main idea", points: 2 },
                { description: "Gives a supporting detail", points: 1 },
              ]
            : [{ description: "Matches the model answer", points: 2 }],
      });
    } else if (type === "true_false") {
      out.push({
        type,
        question: `True or false (#${i + 1}): ${sentence}`,
        correctAnswer: "True",
        distractors: [],
        explanation: `The statement is taken directly from the material.${note}`,
        sourceQuote: sentence,
        difficulty: "easy",
        tags: ["Cell Biology", "true or false"],
      });
    } else {
      out.push({
        type,
        question: `Fake question #${i + 1} about: ${sentence.slice(0, 60)}`,
        correctAnswer: `Correct answer ${i + 1}`,
        distractors: [`Wrong answer ${i + 1}a`, `Wrong answer ${i + 1}b`, `Wrong answer ${i + 1}c`],
        explanation: `Because the material says so.${note}`,
        sourceQuote: sentence,
        difficulty: "medium",
        tags: ["Cell Biology", "#Organelles"],
      });
    }
  }
  if (figureIds.length && out.length) out[0] = { ...out[0], figureId: figureIds[0], figureDescription: `Figure ${figureIds[0]} from the document` };
  return out;
}

/**
 * Deterministic stand-in for AI grading suggestions (e2e tests): a rubric line earns full points
 * when the answer shares a word of 5+ letters with the model answer, otherwise 0.
 */
export function fakeSuggestGrades(input: {
  modelAnswer: string;
  rubric: { id: string; description: string; points: number }[];
  answers: { key: string; text: string }[];
}) {
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-záéíóúñ]{5,}/g) ?? []);
  const model = words(input.modelAnswer);
  return {
    suggestions: input.answers.map((a) => {
      const hit = [...words(a.text)].some((w) => model.has(w));
      return {
        key: a.key,
        criteria: input.rubric.map((c) => ({ id: c.id, points: hit ? c.points : 0, reason: hit ? "Matches the model answer." : "Doesn't cover this point." })),
        comment: hit ? "Good answer." : "Review this topic.",
      };
    }),
  };
}
