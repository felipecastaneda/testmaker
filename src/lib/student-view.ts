import { isOpen, OPEN_MAX_LENGTH, orderOptions, pointsOf } from "./question-utils";
import { questionImage, type ShownImage } from "./question-images";
import type { QuestionData, QuestionType } from "./types";

/**
 * What a student may see of a question: no correct answer, explanation, source quote,
 * model, tags or difficulty. Options come pre-mixed (seeded, so a student sees the same
 * order every time). Every place that sends questions to students must use this.
 */
export interface StudentQuestion {
  id: string;
  type: QuestionType;
  question: string;
  options: string[];
  points: number;
  imageUrl?: string;
  /** The question's image (link, description, size). */
  image?: ShownImage;
  /** Written-answer questions (no options): the most characters accepted. */
  maxLength?: number;
}

export function toStudentQuestion(q: QuestionData, seed: string): StudentQuestion {
  const view: StudentQuestion = {
    id: q.id,
    type: q.type ?? "multiple_choice",
    question: q.question,
    options: orderOptions(q, seed),
    points: pointsOf(q),
  };
  const image = questionImage(q);
  if (image) view.image = image;
  if (q.imageUrl && !q.image) view.imageUrl = q.imageUrl;
  if (isOpen(q)) view.maxLength = q.type === "essay" ? OPEN_MAX_LENGTH.essay : OPEN_MAX_LENGTH.short_answer;
  return view;
}
