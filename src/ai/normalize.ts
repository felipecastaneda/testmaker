import { MAX_RUBRIC_CRITERIA, normalizeTags } from "@/lib/question-utils";
import type { Difficulty, DifficultySetting, QuestionType } from "@/lib/types";

export interface RawGeneratedQuestion {
  type?: string;
  question?: string;
  correctAnswer?: string;
  distractors?: string[];
  explanation?: string;
  sourceQuote?: string;
  difficulty?: string;
  tags?: string[];
  rubric?: { description?: string; points?: number }[];
  figureId?: string;
  figureDescription?: string;
}

export interface NormalizedQuestion {
  type: QuestionType;
  question: string;
  correctAnswer: string;
  distractors: string[];
  explanation?: string;
  sourceQuote?: string;
  difficulty?: Difficulty;
  tags?: string[];
  /** Open questions; ids are added when the question is saved. */
  rubric?: { description: string; points: number }[];
  /** About a document figure (its id from the request, and a description for screen readers). */
  figure?: { id: string; alt: string };
}

/** The AI suggests at most this many tags per question. */
export const MAX_AI_TAGS = 3;

export interface NormalizeOptions {
  sourceText: string;
  count: number;
  questionTypes: QuestionType[];
  difficulty: DifficultySetting;
  distractorsPerQuestion?: number;
  /** Ids of the figures sent with this batch; other ids are ignored. */
  figureIds?: string[];
}

const DIFFICULTIES: Difficulty[] = ["easy", "medium", "hard"];

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Clean up model output: drop malformed questions, fix up true/false answers,
 * de-duplicate distractors, and discard "source quotes" that don't actually
 * appear in the document (a cheap hallucination check).
 */
export function normalizeGeneratedQuestions(
  raw: RawGeneratedQuestion[],
  { sourceText, count, questionTypes, difficulty, distractorsPerQuestion = 3, figureIds = [] }: NormalizeOptions
): NormalizedQuestion[] {
  const source = squash(sourceText);
  const result: NormalizedQuestion[] = [];
  const usedFigures = new Set<string>();

  for (const item of raw) {
    const question = item.question?.trim();
    let correctAnswer = item.correctAnswer?.trim();
    if (!question || !correctAnswer) continue;

    const type: QuestionType =
      item.type === "true_false" || item.type === "short_answer" || item.type === "essay" ? item.type : "multiple_choice";
    if (!questionTypes.includes(type)) continue;

    let distractors: string[];
    let rubric: NormalizedQuestion["rubric"];
    if (type === "short_answer" || type === "essay") {
      distractors = [];
      rubric = normalizeRubric(item.rubric, type);
    } else if (type === "true_false") {
      const tf = correctAnswer.toLowerCase();
      if (tf !== "true" && tf !== "false") continue;
      correctAnswer = tf === "true" ? "True" : "False";
      distractors = [correctAnswer === "True" ? "False" : "True"];
    } else {
      const seen = new Set([correctAnswer.toLowerCase()]);
      distractors = [];
      for (const d of item.distractors ?? []) {
        const clean = d?.trim();
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        distractors.push(clean);
      }
      distractors = distractors.slice(0, distractorsPerQuestion);
      if (distractors.length < 2) continue;
    }

    const quote = item.sourceQuote?.trim().replace(/^["“]|["”]$/g, "");
    const verifiedQuote = quote && quote.length >= 8 && source.includes(squash(quote)) ? quote : undefined;

    const itemDifficulty = DIFFICULTIES.includes(item.difficulty as Difficulty)
      ? (item.difficulty as Difficulty)
      : undefined;

    result.push({
      type,
      question,
      correctAnswer,
      distractors,
      explanation: item.explanation?.trim() || undefined,
      sourceQuote: verifiedQuote,
      difficulty: difficulty === "mixed" ? itemDifficulty : difficulty,
      ...(rubric ? { rubric } : {}),
      ...(() => {
        // One question per figure, and only figures that were actually sent.
        const id = item.figureId?.trim();
        if (!id || !figureIds.includes(id) || usedFigures.has(id)) return {};
        usedFigures.add(id);
        return { figure: { id, alt: (item.figureDescription ?? "").replace(/\s+/g, " ").trim().slice(0, 300) } };
      })(),
      ...(() => {
        const tags = normalizeTags(item.tags, MAX_AI_TAGS);
        return tags.length ? { tags } : {};
      })(),
    });
    if (result.length >= count) break;
  }
  return result;
}

/**
 * Keep rubric lines with a description and sensible points (0.5–10, whole or half). If the model
 * sent none, the question gets a single "matches the model answer" line.
 */
function normalizeRubric(raw: RawGeneratedQuestion["rubric"], type: "short_answer" | "essay"): { description: string; points: number }[] {
  const clean = (raw ?? [])
    .map((c) => ({
      description: (c?.description ?? "").replace(/\s+/g, " ").trim().slice(0, 500),
      points: Math.round(Math.min(10, Math.max(0.5, Number(c?.points) || 1)) * 2) / 2,
    }))
    .filter((c) => c.description)
    .slice(0, MAX_RUBRIC_CRITERIA);
  return clean.length ? clean : [{ description: "Matches the model answer", points: type === "essay" ? 4 : 2 }];
}
