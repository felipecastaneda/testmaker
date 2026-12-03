'use server';

import { z } from 'zod';
import type {
  ActionResult,
  QuestionData,
  QuestionImage,
  SaveMode,
  SaveTestOutcome,
  StoredTest,
  TestSummary,
  TestVersionSummary,
} from '@/lib/types';
import { UserFacingError, withUser } from '@/server/action-result';
import { serverConfig } from '@/server/config';
import * as repo from '@/server/tests-repo';
import { validImage } from '@/server/images-store';
import { isOpen, MAX_POINTS, MAX_RUBRIC_CRITERIA, normalizeTags, withRubricPoints } from '@/lib/question-utils';
import { ensureUserWorkspace, listViewableCourseIds } from '@/server/workspace';

const MAX_QUESTIONS_PER_SAVE = 500;

const Rubric = z
  .array(
    z.object({
      id: z.string().min(1).max(100),
      description: z.string().trim().min(1, 'Each rubric line needs a description.').max(500),
      points: z.number().min(0).max(MAX_POINTS).multipleOf(0.5, 'Rubric points must be whole or half numbers.'),
    })
  )
  .min(1)
  .max(MAX_RUBRIC_CRITERIA);

const QuestionSchema = z
  .object({
    id: z.string().min(1).max(200),
    question: z.string().trim().min(1).max(5_000),
    // Open questions: the model answer (essays can be long).
    correctAnswer: z.string().trim().min(1).max(10_000),
    distractors: z.array(z.string().trim().min(1).max(2_000)).max(6),
    type: z.enum(['multiple_choice', 'true_false', 'short_answer', 'essay']).optional(),
    rubric: Rubric.optional(),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
    explanation: z.string().max(5_000).optional(),
    sourceQuote: z.string().max(5_000).optional(),
    imageUrl: z.string().url().max(2_000).optional(),
    image: z.custom<QuestionImage>((v) => validImage(v), 'Invalid image.').optional(),
    sourceModel: z.string().max(100).optional(),
    points: z.number().min(0).max(MAX_POINTS).multipleOf(0.5, 'Points must be whole or half numbers.').optional(),
    // Cleaned the same way the editor and the AI output are.
    tags: z.array(z.string().max(200)).max(50).transform((t) => normalizeTags(t)).optional(),
  })
  .refine((q) => isOpen(q) || q.distractors.length >= 1, { message: "Choice questions need at least one wrong option.", path: ["distractors"] })
  .refine((q) => isOpen(q) || q.correctAnswer.length <= 2_000, { message: "Answers are limited to 2000 characters.", path: ["correctAnswer"] })
  .transform((q) => withRubricPoints(isOpen(q) ? { ...q, distractors: [] } : { ...q, rubric: undefined }));

function parseQuestions(questions: unknown, max = MAX_QUESTIONS_PER_SAVE): QuestionData[] {
  const parsed = z.array(QuestionSchema).max(max).safeParse(questions);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new UserFacingError(`Invalid question data${issue ? ` (${issue.path.join('.')}: ${issue.message})` : ''}.`);
  }
  return parsed.data;
}

function parseQuestion(question: unknown): QuestionData {
  return parseQuestions([question], 1)[0];
}

export async function listTests(idToken: string): Promise<ActionResult<TestSummary[]>> {
  return withUser(idToken, async (user) => {
    const workspace = await ensureUserWorkspace(user);
    if (user.email === serverConfig.legacyOwnerEmail) {
      await repo.migrateLegacyTests(user.uid, { orgId: workspace.personalOrgId, courseId: workspace.defaultCourseId });
    }
    return repo.listTests(await listViewableCourseIds(user.uid));
  });
}

export async function loadTest(idToken: string, testId: string): Promise<ActionResult<StoredTest>> {
  return withUser(idToken, (user) => repo.loadTest(user, testId));
}

export async function saveTest(
  idToken: string,
  name: string,
  questions: QuestionData[],
  mode: SaveMode,
  /** Defaults to the user's personal "My tests" course. */
  courseId?: string
): Promise<ActionResult<SaveTestOutcome>> {
  return withUser(idToken, async (user) => {
    if (!['new_version', 'append', 'recreate'].includes(mode)) throw new UserFacingError('Invalid save mode.');
    if (typeof name !== 'string' || name.length > 120) throw new UserFacingError('Test names are limited to 120 characters.');
    const targetCourse = courseId ?? (await ensureUserWorkspace(user)).defaultCourseId;
    return repo.saveTest(user, targetCourse, name, parseQuestions(questions), mode);
  });
}

export async function updateQuestion(idToken: string, testId: string, question: QuestionData): Promise<ActionResult> {
  return withUser(idToken, (user) => repo.updateQuestion(user, testId, parseQuestion(question)));
}

export async function deleteQuestion(idToken: string, testId: string, questionId: string): Promise<ActionResult> {
  return withUser(idToken, (user) => repo.deleteQuestion(user, testId, String(questionId)));
}

export async function reorderQuestions(idToken: string, testId: string, orderedIds: string[]): Promise<ActionResult> {
  return withUser(idToken, (user) => {
    const ids = z.array(z.string().min(1).max(200)).max(MAX_QUESTIONS_PER_SAVE * 10).parse(orderedIds);
    return repo.reorderQuestions(user, testId, ids);
  });
}

export async function deleteTest(idToken: string, testId: string): Promise<ActionResult> {
  return withUser(idToken, (user) => repo.deleteTest(user, testId));
}

export async function listVersions(idToken: string, testId: string): Promise<ActionResult<TestVersionSummary[]>> {
  return withUser(idToken, (user) => repo.listVersions(user, testId));
}

export async function restoreVersion(idToken: string, testId: string, version: number): Promise<ActionResult<number>> {
  return withUser(idToken, (user) => {
    if (!Number.isInteger(version) || version < 1) throw new UserFacingError('Invalid version.');
    return repo.restoreVersion(user, testId, version);
  });
}

/** Upload an image for a question (base64, already scaled in the browser). Returns the image to save on the question. */
export async function uploadQuestionImage(
  idToken: string,
  testId: string,
  upload: { base64: string; width: number; height: number }
): Promise<ActionResult<QuestionImage>> {
  return withUser(idToken, (user) => {
    const u = z
      .object({ base64: z.string().min(1).max(3_000_000), width: z.number().min(1).max(10_000), height: z.number().min(1).max(10_000) })
      .safeParse(upload);
    if (!u.success) throw new UserFacingError('That image couldn’t be read.');
    return repo.uploadQuestionImage(user, z.string().min(1).max(200).parse(testId), Buffer.from(u.data.base64, 'base64'), u.data);
  });
}
