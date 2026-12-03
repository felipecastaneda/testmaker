"use client";

import { useMemo, useState } from "react";
import { Check, Eye, EyeOff, Loader2, Sparkles } from "lucide-react";
import { gradeOpenAnswer, suggestGrades, zeroBlankAnswers } from "@/app/actions/assignments";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import type { GradebookAttempt, GradebookQuestion, GradebookView } from "@/lib/gradebook";
import { formatPoints } from "@/lib/question-utils";
import { suggestionTotal } from "@/lib/ai-grading";

interface GradeAnswersProps {
  assignmentId: string;
  view: GradebookView;
  canEdit: boolean;
  /** Reload the gradebook after grades change. */
  onChanged: () => Promise<void> | void;
  onViewScan: (attempt: GradebookAttempt) => void;
}

const blank = (a: GradebookAttempt, qid: string) => !(a.answers[qid] ?? "").trim();

/**
 * Grade written answers one question at a time, across students (faster and fairer than
 * student by student). Names are hidden by default to reduce bias.
 */
export function GradeAnswers({ assignmentId, view, canEdit, onChanged, onViewScan }: GradeAnswersProps) {
  const { callAction } = useAuth();
  const open = view.questions.filter((q) => q.open);
  const [questionId, setQuestionId] = useState(open[0]?.id ?? "");
  const [showNames, setShowNames] = useState(false);
  const [onlyPending, setOnlyPending] = useState(true);
  const [busy, setBusy] = useState(false);
  const q = open.find((x) => x.id === questionId) ?? open[0];

  // A stable, anonymous order: by attempt id, not by name.
  const submitted = useMemo(() => view.allAttempts.filter((a) => a.status === "submitted" && a.grade).sort((x, y) => x.id.localeCompare(y.id)), [view.allAttempts]);
  if (!q) return null;
  const pendingFor = (x: GradebookQuestion) => submitted.filter((a) => a.grade!.perQuestion[x.id]?.status === "pending").length;
  const shown = submitted.filter((a) => !onlyPending || a.grade!.perQuestion[q.id]?.status === "pending");
  const blanks = submitted.filter((a) => a.source !== "paper" && blank(a, q.id) && a.grade!.perQuestion[q.id]?.status === "pending").length;

  const isPending = (a: GradebookAttempt) => a.grade!.perQuestion[q.id]?.status === "pending";
  // Answers the AI could look at: written online, not blank, ungraded, no suggestion yet.
  const suggestable = submitted.filter((a) => a.source !== "paper" && !blank(a, q.id) && isPending(a) && !a.aiSuggestions[q.id]).length;
  const withSuggestion = shown.filter((a) => isPending(a) && a.aiSuggestions[q.id]);

  const suggest = async () => {
    setBusy(true);
    const result = await callAction((t) => suggestGrades(t, assignmentId, q.id));
    setBusy(false);
    if (!result.success || !result.data) {
      toast({ title: "Couldn't get suggestions", description: result.error, variant: "destructive" });
      return;
    }
    const { suggested, remaining } = result.data;
    toast({
      title: `Suggested scores for ${suggested} ${suggested === 1 ? "answer" : "answers"}`,
      description: remaining ? `${remaining} more: click Suggest scores again.` : "Review each one, then save or accept them.",
    });
    await onChanged();
  };

  /** Save every pending answer shown that has a suggestion, exactly as suggested. */
  const acceptAll = async () => {
    if (!confirm(`Save the AI's suggested scores and comments for ${withSuggestion.length} ${withSuggestion.length === 1 ? "answer" : "answers"} as they are?`)) return;
    setBusy(true);
    let failed = 0;
    for (const a of withSuggestion) {
      const s = a.aiSuggestions[q.id];
      const result = await callAction((t) => gradeOpenAnswer(t, assignmentId, a.id, q.id, s.criteria, s.comment));
      if (!result.success) failed++;
    }
    setBusy(false);
    toast(
      failed
        ? { title: `${failed} couldn't be saved`, description: "Try those again one by one.", variant: "destructive" }
        : { title: `Saved ${withSuggestion.length} suggested ${withSuggestion.length === 1 ? "grade" : "grades"}` }
    );
    await onChanged();
  };

  const zeroBlanks = async () => {
    setBusy(true);
    const result = await callAction((t) => zeroBlankAnswers(t, assignmentId, q.id));
    setBusy(false);
    if (!result.success) toast({ title: "Couldn't save", description: result.error, variant: "destructive" });
    else {
      toast({ title: `Gave 0 to ${result.data} blank ${result.data === 1 ? "answer" : "answers"}` });
      await onChanged();
    }
  };

  return (
    <div className="space-y-4" data-testid="grade-answers">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="grade-question" className="text-xs font-medium text-slate-600">
            Question
          </label>
          <select
            id="grade-question"
            className="h-9 px-3 rounded-md border border-input bg-white text-sm max-w-md"
            value={q.id}
            onChange={(e) => setQuestionId(e.target.value)}
          >
            {open.map((x) => (
              <option key={x.id} value={x.id}>
                Q{view.questions.indexOf(x) + 1} · {x.type === "essay" ? "Essay" : "Short answer"} · {pendingFor(x)} to grade
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} />
          Only answers to grade
        </label>
        <Button variant="ghost" size="sm" onClick={() => setShowNames(!showNames)}>
          {showNames ? <EyeOff className="h-4 w-4 mr-1" /> : <Eye className="h-4 w-4 mr-1" />}
          {showNames ? "Hide names" : "Show names"}
        </Button>
        {canEdit && blanks > 0 && (
          <Button variant="outline" size="sm" onClick={zeroBlanks} disabled={busy}>
            Give 0 to {blanks} blank {blanks === 1 ? "answer" : "answers"}
          </Button>
        )}
        {canEdit && view.aiGrading && suggestable > 0 && (
          <Button variant="outline" size="sm" onClick={suggest} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Sparkles className="h-4 w-4 mr-1" />}
            Suggest scores ({suggestable})
          </Button>
        )}
        {canEdit && view.aiGrading && withSuggestion.length > 0 && (
          <Button size="sm" onClick={acceptAll} disabled={busy}>
            Accept {withSuggestion.length} {withSuggestion.length === 1 ? "suggestion" : "suggestions"}
          </Button>
        )}
      </div>
      {canEdit && !view.aiGrading && (
        <p className="text-xs text-muted-foreground -mt-2" data-testid="ai-grading-off">
          AI score suggestions are off. An owner or admin can turn them on in Settings → Organization (only answer texts are sent, never names).
        </p>
      )}
      {canEdit && view.aiGrading && (
        <p className="text-xs text-muted-foreground -mt-2">
          Suggestions are a starting point: check each one. Only the question, model answer, rubric and answer text are sent to the AI, never names or IDs.
        </p>
      )}

      <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 space-y-2 text-sm">
        <p className="font-medium text-slate-800">{q.question}</p>
        <p className="text-slate-700">
          <span className="font-medium">Model answer:</span> {q.correctAnswer}
        </p>
        <ul className="text-xs text-slate-600 space-y-0.5">
          {(q.rubric ?? []).map((c) => (
            <li key={c.id}>
              • {c.description} ({formatPoints(c.points)})
            </li>
          ))}
        </ul>
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-slate-500 text-center py-6" data-testid="grade-done">
          {onlyPending ? "Every answer to this question is graded." : "No submitted answers yet."}
        </p>
      ) : (
        <ol className="space-y-3">
          {shown.map((attempt) => (
            <AnswerCard
              // Re-mounted when a suggestion arrives, so it fills the inputs.
              key={`${attempt.id}:${q.id}:${attempt.aiSuggestions[q.id]?.at ?? ""}`}
              label={`${showNames ? attempt.studentName || attempt.studentId : `Student ${submitted.indexOf(attempt) + 1}`}${attempt.attemptNumber > 1 ? ` (attempt ${attempt.attemptNumber})` : ""}`}
              attempt={attempt}
              question={q}
              canEdit={canEdit}
              onViewScan={() => onViewScan(attempt)}
              onSave={async (criteria, comment) => {
                const result = await callAction((t) => gradeOpenAnswer(t, assignmentId, attempt.id, q.id, criteria, comment));
                if (!result.success) {
                  toast({ title: "Couldn't save the grade", description: result.error, variant: "destructive" });
                  return false;
                }
                await onChanged();
                return true;
              }}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

function AnswerCard({
  label,
  attempt,
  question,
  canEdit,
  onViewScan,
  onSave,
}: {
  label: string;
  attempt: GradebookAttempt;
  question: GradebookQuestion;
  canEdit: boolean;
  onViewScan: () => void;
  onSave: (criteria: Record<string, number>, comment: string) => Promise<boolean>;
}) {
  const current = attempt.grade!.perQuestion[question.id];
  const graded = current?.status === "graded";
  // Ungraded: start from the AI's suggestion, if any. Graded: what the professor saved.
  const suggestion = graded ? undefined : attempt.aiSuggestions[question.id];
  const rubric = question.rubric ?? [];
  const [values, setValues] = useState<Record<string, number>>(() =>
    Object.fromEntries(rubric.map((c) => [c.id, (graded ? current?.criteria?.[c.id] : suggestion?.criteria[c.id]) ?? 0]))
  );
  const [comment, setComment] = useState((graded ? current?.comment : suggestion?.comment) ?? "");
  const [saving, setSaving] = useState(false);
  const total = Object.values(values).reduce((s, x) => s + (Number.isFinite(x) ? x : 0), 0);
  const valid = rubric.every((c) => Number.isFinite(values[c.id]) && values[c.id] >= 0 && values[c.id] <= c.points && Math.round(values[c.id] * 2) === values[c.id] * 2);
  const answer = attempt.answers[question.id] ?? "";
  const onPaper = attempt.source === "paper";

  return (
    <li className="rounded-xl border border-slate-200 p-4 space-y-3" data-testid="answer-card">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-700">{label}</span>
        {current?.status === "graded" ? (
          <span className="text-xs text-emerald-700 inline-flex items-center gap-1" data-testid="answer-graded">
            <Check className="h-3.5 w-3.5" /> Graded · {formatPoints(current.points)}
          </span>
        ) : (
          <span className="text-xs text-amber-700">
            To grade
            {suggestion && (
              <span className="ml-2 rounded-full bg-violet-50 border border-violet-200 px-2 py-0.5 text-violet-700" data-testid="ai-suggested">
                AI suggestion: {formatPoints(suggestionTotal(suggestion))}
              </span>
            )}
          </span>
        )}
      </div>
      {onPaper ? (
        <p className="text-sm text-slate-600">
          Written on the paper answer sheet or booklet.{" "}
          {attempt.hasScan && (
            <button type="button" className="text-primary underline" onClick={onViewScan}>
              View scan
            </button>
          )}
        </p>
      ) : (
        <p className="whitespace-pre-line rounded-lg bg-white border border-slate-100 p-3 text-sm text-slate-800" data-testid="student-answer">
          {answer.trim() ? answer : <span className="italic text-slate-400">No answer</span>}
        </p>
      )}
      {canEdit && (
        <div className="space-y-2">
          {rubric.map((c) => (
            <div key={c.id} className="flex items-center gap-2 text-sm">
              <span className="flex-1 text-slate-700">
                {c.description}
                {suggestion?.reasons[c.id] && (
                  <span className="block text-[11px] text-violet-700" data-testid="ai-reason">
                    AI: {suggestion.reasons[c.id]}
                  </span>
                )}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setValues({ ...values, [c.id]: values[c.id] === c.points ? 0 : c.points })}
                aria-label={`${values[c.id] === c.points ? "No" : "Full"} points for ${c.description}`}
              >
                {values[c.id] === c.points ? "None" : "Full"}
              </Button>
              <Input
                type="number"
                min={0}
                max={c.points}
                step={0.5}
                aria-label={`Points for ${c.description}`}
                value={Number.isFinite(values[c.id]) ? values[c.id] : ""}
                onChange={(e) => setValues({ ...values, [c.id]: e.target.value === "" ? Number.NaN : Number(e.target.value) })}
                className="h-8 w-20 bg-white"
              />
              <span className="text-xs text-muted-foreground w-12">/ {formatPoints(c.points).replace(/ pts?$/, "")}</span>
            </div>
          ))}
          <Input aria-label="Comment for the student" placeholder="Comment for the student (optional)" value={comment} maxLength={2_000} onChange={(e) => setComment(e.target.value)} className="bg-white text-sm" />
          <div className="flex items-center gap-3">
            <Button
              size="sm"
              disabled={!valid || saving}
              onClick={async () => {
                setSaving(true);
                await onSave(values, comment);
                setSaving(false);
              }}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : `Save ${formatPoints(total)}`}
            </Button>
            {!valid && <span className="text-xs text-rose-600">Each line: 0 up to its points, in halves.</span>}
          </div>
        </div>
      )}
    </li>
  );
}
