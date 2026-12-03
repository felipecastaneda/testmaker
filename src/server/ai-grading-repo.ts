import "server-only";
import { FieldPath } from "firebase-admin/firestore";
import { adminDb } from "./admin";
import { requireEditable } from "./assignments-repo";
import type { StoredQuestion } from "./attempts-repo";
import type { AuthedUser } from "./auth";
import { serverConfig } from "./config";
import { UserFacingError } from "./errors";
import { fakeSuggestGrades } from "./fake-ai";
import { getGradingSettings } from "./settings-repo";
import { DEFAULT_MODEL_ID } from "@/ai/models";
import { cleanSuggestion, SUGGEST_BATCH, SUGGEST_DAILY_LIMIT, SUGGEST_MAX_PER_CLICK, type AiSuggestion } from "@/lib/ai-grading";
import { isOpen } from "@/lib/question-utils";

/*
 * AI grading suggestions (opt-in per organization: setting grading.aiSuggestions).
 * Sends only the question, model answer, rubric and the answer texts under opaque keys;
 * stores the result as attempt.aiSuggestion[qid], which only professors see. Never a grade.
 */

const ATTEMPTS = "attempts";
const QUESTIONS = "questions";

/** Is the organization's AI grading switched on? (For the gradebook.) */
export async function aiGradingEnabled(orgId: string): Promise<boolean> {
  return (await getGradingSettings(orgId)).aiSuggestions;
}

/** Reserve `count` suggestions in today's usage; throws when over the daily limit. */
async function reserve(uid: string, count: number): Promise<void> {
  const db = adminDb();
  const day = new Date().toISOString().slice(0, 10);
  const ref = db.collection("usage").doc(`${uid}_${day}`);
  await db.runTransaction(async (tx) => {
    const used: number = (await tx.get(ref)).get("gradingSuggestions") ?? 0;
    if (used + count > SUGGEST_DAILY_LIMIT) {
      throw new UserFacingError(`Daily limit for AI suggestions reached (${used} of ${SUGGEST_DAILY_LIMIT} answers today). Grade the rest by hand, or try tomorrow.`);
    }
    tx.set(ref, { ownerId: uid, day, gradingSuggestions: used + count, updatedAt: new Date().toISOString() }, { merge: true });
  });
}

export interface SuggestResult {
  suggested: number;
  /** Ungraded answers still without a suggestion after this run. */
  remaining: number;
}

/** Suggest rubric points for up to SUGGEST_MAX_PER_CLICK ungraded answers to one written question. */
export async function suggestGrades(user: AuthedUser, id: string, questionId: string): Promise<SuggestResult> {
  const { ref, snap } = await requireEditable(user, id);
  const settings = await getGradingSettings(snap.get("orgId"));
  if (!settings.aiSuggestions) {
    throw new UserFacingError("AI grading suggestions are off for your organization. An owner or admin can turn them on in Settings → Organization.");
  }
  const q = (await ref.collection(QUESTIONS).doc(questionId).get()).data() as StoredQuestion | undefined;
  if (!q || !isOpen(q)) throw new UserFacingError("Suggestions are only for written-answer questions.");
  const rubric = q.rubric ?? [];
  if (!rubric.length) throw new UserFacingError("This question has no rubric to grade against.");

  // Ungraded, written online, not blank, and not suggested yet.
  const attempts = (await ref.collection(ATTEMPTS).get()).docs.filter((d) => {
    const a = d.data();
    const text = a.answers?.[questionId];
    return a.submittedAt && a.source !== "paper" && typeof text === "string" && text.trim() && !a.manual?.[questionId] && !a.aiSuggestion?.[questionId];
  });
  if (!attempts.length) return { suggested: 0, remaining: 0 };
  const chosen = attempts.slice(0, SUGGEST_MAX_PER_CLICK);
  await reserve(user.uid, chosen.length);

  const model = settings.allowedModels.includes(DEFAULT_MODEL_ID) ? DEFAULT_MODEL_ID : settings.allowedModels[0];
  const at = new Date().toISOString();
  const results = new Map<string, AiSuggestion>();
  const batches = Array.from({ length: Math.ceil(chosen.length / SUGGEST_BATCH) }, (_, i) => chosen.slice(i * SUGGEST_BATCH, (i + 1) * SUGGEST_BATCH));

  await Promise.all(
    batches.map(async (batch) => {
      // Opaque keys: the model never sees which student wrote what.
      const answers = batch.map((d, i) => ({ key: `A${i + 1}`, text: String(d.get("answers")[questionId]).slice(0, 6_000) }));
      const input = { question: q.question, modelAnswer: q.correctAnswer, rubric: rubric.map(({ id, description, points }) => ({ id, description, points })), answers, model };
      let output;
      try {
        if (serverConfig.fakeAi) output = fakeSuggestGrades(input);
        else {
          const { suggestGradesFlow } = await import("@/ai/flows/suggest-grades");
          output = await suggestGradesFlow(input);
        }
      } catch (error) {
        console.error("AI grading suggestions failed:", error);
        return; // that batch stays without suggestions; the professor can retry
      }
      batch.forEach((d, i) => {
        const raw = output.suggestions.find((s) => s.key === `A${i + 1}`);
        if (raw) results.set(d.id, cleanSuggestion(raw, rubric, model, at));
      });
    })
  );

  const writer = adminDb().bulkWriter();
  for (const [attemptId, suggestion] of results) {
    writer.update(ref.collection(ATTEMPTS).doc(attemptId), new FieldPath("aiSuggestion", questionId), suggestion);
  }
  await writer.close();
  if (!results.size) throw new UserFacingError("The AI couldn't suggest scores right now. Try again in a minute.");
  return { suggested: results.size, remaining: attempts.length - results.size };
}
