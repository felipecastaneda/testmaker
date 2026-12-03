"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, CheckCircle2, Clock, Loader2, X, XCircle } from "lucide-react";
import { checkExamAnswer, getExam, recordFocusLoss, revealExamAnswer, saveExamAnswer, startNextExamAttempt, submitExam } from "@/app/actions/take";
import { Button } from "@/components/ui/button";
import type { JoinResult, StudentExamView } from "@/lib/exam-types";
import { attemptLabel } from "@/lib/attempts";
import type { PracticeFeedback } from "@/lib/practice";
import { altOr } from "@/lib/question-images";
import { formatPoints, optionLetter } from "@/lib/question-utils";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** A student's exam: answer, autosave, countdown, submit, and results when released. */
export function ExamRunner({
  token,
  initial,
  onNextAttempt,
}: {
  token: string;
  initial: StudentExamView;
  /** Practice with several attempts: "Try again" started a new attempt. */
  onNextAttempt?: (next: JoinResult) => void;
}) {
  const [view, setView] = useState(initial);
  const [answers, setAnswers] = useState<Record<string, string>>(initial.answers);
  const practice = initial.mode === "practice";
  // Practice: the option picked but not checked yet, and the server's feedback per question.
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Record<string, PracticeFeedback>>(initial.practice ?? {});
  const [checking, setChecking] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [submitting, setSubmitting] = useState(false);
  // Server time minus local time, so a wrong clock on the student's device doesn't matter.
  const [offset, setOffset] = useState(() => Date.parse(initial.serverNow) - Date.now());
  const [now, setNow] = useState(() => Date.parse(initial.serverNow));
  const pending = useRef(0);
  const autoSubmitted = useRef(false);

  const refresh = useCallback(async () => {
    const result = await getExam(token);
    if (result.success && result.data) {
      setOffset(Date.parse(result.data.serverNow) - Date.now());
      setView(result.data);
      setAnswers(result.data.answers);
      setFeedback(result.data.practice ?? {});
    }
  }, [token]);

  const submit = useCallback(async () => {
    setSubmitting(true);
    const result = await submitExam(token);
    setSubmitting(false);
    if (result.success && result.data) setView(result.data);
    else setSave({ kind: "error", message: result.error ?? "Couldn't submit. Check your connection and try again." });
  }, [token]);

  const inProgress = view.status === "in_progress";
  const remaining = view.deadline ? Date.parse(view.deadline) - now : null;

  useEffect(() => {
    if (!inProgress || !view.deadline) return;
    const timer = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(timer);
  }, [inProgress, view.deadline, offset]);

  // Time's up: check the server first (the professor may have given extra time), then
  // submit whatever has been saved (the server would anyway).
  useEffect(() => {
    if (!inProgress || remaining === null || remaining > 0 || autoSubmitted.current) return;
    autoSubmitted.current = true;
    void (async () => {
      const fresh = await getExam(token);
      if (fresh.success && fresh.data) {
        const serverNow = Date.parse(fresh.data.serverNow);
        if (fresh.data.status === "in_progress" && fresh.data.deadline && Date.parse(fresh.data.deadline) > serverNow) {
          setOffset(serverNow - Date.now());
          setView(fresh.data);
          autoSubmitted.current = false;
          return;
        }
      }
      await submit();
    })();
  }, [inProgress, remaining, submit, token]);

  // Tell the professor (as information only) each time the student leaves the exam page.
  useEffect(() => {
    if (!inProgress) return;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void recordFocusLoss(token);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [inProgress, token]);

  const over = (qid: string) => feedback[qid]?.status === "solved" || feedback[qid]?.status === "revealed";

  /** Practice: send the picked option (or ask for the answer) and show the server's verdict. */
  const practiceAction = async (questionId: string, run: (t: string) => ReturnType<typeof checkExamAnswer>, option?: string) => {
    setChecking(questionId);
    const result = await run(token);
    setChecking(null);
    if (!result.success || !result.data) {
      setSave({ kind: "error", message: result.error ?? "Couldn't check your answer. Check your connection." });
      if (/submitted|closed|valid|Time is up/i.test(result.error ?? "")) await refresh();
      return;
    }
    setFeedback((prev) => ({ ...prev, [questionId]: result.data! }));
    // The first checked try is the graded answer.
    if (option !== undefined) setAnswers((prev) => (prev[questionId] === undefined ? { ...prev, [questionId]: option } : prev));
    setSave({ kind: "saved" });
  };

  const choose = async (questionId: string, option: string) => {
    if (!inProgress) return;
    if (practice) {
      if (!over(questionId) && !feedback[questionId]?.wrong.includes(option)) setPicked((prev) => ({ ...prev, [questionId]: option }));
      return;
    }
    setAnswers((prev) => ({ ...prev, [questionId]: option }));
    pending.current += 1;
    setSave({ kind: "saving" });
    const result = await saveExamAnswer(token, questionId, option);
    pending.current -= 1;
    if (!result.success) {
      setSave({ kind: "error", message: result.error ?? "Couldn't save your answer. Check your connection." });
      // Submitted or closed elsewhere: show the real state.
      if (/submitted|closed|valid/i.test(result.error ?? "")) await refresh();
      return;
    }
    if (pending.current === 0) setSave({ kind: "saved" });
  };

  const answered = view.questions.filter((q) => answers[q.id] !== undefined && answers[q.id] !== "").length;

  const confirmSubmit = () => {
    const missing = view.questions.length - answered;
    const message = missing > 0 ? `You haven't answered ${missing} question(s). Submit anyway?` : "Submit your answers? You can't change them afterwards.";
    if (confirm(message)) void submit();
  };

  if (!inProgress) return <Submitted view={view} token={token} onNextAttempt={onNextAttempt} />;

  return (
    <div className="space-y-6">
      <div className="sticky top-0 z-10 -mx-4 px-4 py-3 bg-slate-50/95 backdrop-blur border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold font-headline text-slate-800 truncate">{view.title}</h1>
          <p className="text-xs text-muted-foreground">
            {view.studentName} · {answered} of {view.questions.length} answered
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground" aria-live="polite" data-testid="save-status">
            {save.kind === "saving" && "Saving…"}
            {save.kind === "saved" && (
              <span className="inline-flex items-center gap-1 text-emerald-700">
                <Check className="h-3 w-3" /> All answers saved
              </span>
            )}
            {save.kind === "error" && <span className="text-rose-600">{save.message}</span>}
          </span>
          {remaining !== null && (
            <span
              className={`inline-flex items-center gap-1 font-mono text-sm font-semibold px-2 py-1 rounded-md ${remaining < 60_000 ? "bg-rose-100 text-rose-700" : "bg-white border border-slate-200 text-slate-700"}`}
              aria-label="Time remaining"
              data-testid="time-remaining"
            >
              <Clock className="h-3.5 w-3.5" /> {formatRemaining(remaining)}
            </span>
          )}
        </div>
      </div>

      <ol className="space-y-5">
        {view.questions.map((q, i) => (
          <li key={q.id} className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 sm:p-6 space-y-4" data-testid="exam-question">
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-semibold text-slate-800 leading-relaxed whitespace-pre-line">
                <span className="text-slate-400 mr-1">{i + 1}.</span> {q.question}
              </h2>
              <span className="text-[11px] text-muted-foreground whitespace-nowrap">{formatPoints(q.points)}</span>
            </div>
            {(q.image ?? q.imageUrl) && (
              // Tap to open full size in a new tab (small phone screens).
              <a href={q.image?.url ?? q.imageUrl ?? ""} target="_blank" rel="noreferrer" className="block w-fit" data-testid="question-image">
                {/* eslint-disable-next-line @next/next/no-img-element -- private Storage link */}
                <img
                  src={q.image?.url ?? q.imageUrl ?? ""}
                  alt={altOr({ alt: q.image?.alt ?? "" }, i + 1)}
                  className="max-h-80 max-w-full rounded-lg border bg-white"
                />
              </a>
            )}
            {q.maxLength ? (
              <WrittenAnswer
                questionNumber={i + 1}
                maxLength={q.maxLength}
                essay={q.type === "essay"}
                initial={answers[q.id] ?? ""}
                locked={practice && !!feedback[q.id]}
                practice={practice}
                busy={checking === q.id}
                feedback={feedback[q.id]}
                onSave={(text) => choose(q.id, text)}
                onCheck={(text) => practiceAction(q.id, (t) => checkExamAnswer(t, q.id, text), text)}
              />
            ) : (
            <div role="radiogroup" aria-label={`Answers for question ${i + 1}`} className="grid gap-2">
              {q.options.map((option, oi) => {
                const fb = feedback[q.id];
                const wrong = practice && !!fb?.wrong.includes(option);
                const right = practice && over(q.id) && fb?.correctAnswer === option;
                const selected = practice ? !over(q.id) && picked[q.id] === option : answers[q.id] === option;
                const locked = practice && (over(q.id) || wrong);
                const style = right
                  ? "bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500"
                  : wrong
                    ? "bg-rose-50 border-rose-300 text-slate-500"
                    : selected
                      ? "bg-primary/5 border-primary ring-1 ring-primary"
                      : locked || (practice && over(q.id))
                        ? "border-slate-200"
                        : "border-slate-200 hover:border-primary/50 hover:bg-primary/5";
                const badge = right
                  ? "bg-emerald-500 border-emerald-500 text-white"
                  : wrong
                    ? "bg-rose-100 border-rose-300 text-rose-600"
                    : selected
                      ? "bg-primary border-primary text-white"
                      : "border-slate-200 text-slate-400";
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-disabled={locked || undefined}
                    onClick={() => choose(q.id, option)}
                    className={`flex items-center gap-3 w-full text-left rounded-xl border px-4 py-3 text-sm transition-all ${style} ${locked ? "cursor-default" : ""}`}
                  >
                    <span className={`flex items-center justify-center w-7 h-7 rounded-full border-2 text-xs font-bold shrink-0 ${badge}`}>
                      {right ? <Check className="h-4 w-4" /> : wrong ? <X className="h-4 w-4" /> : optionLetter(oi)}
                    </span>
                    {option}
                  </button>
                );
              })}
            </div>
            )}
            {practice && !q.maxLength && (
              <PracticeControls
                feedback={feedback[q.id]}
                picked={picked[q.id]}
                busy={checking === q.id}
                canReveal={view.canReveal === true}
                onCheck={() => practiceAction(q.id, (t) => checkExamAnswer(t, q.id, picked[q.id]!), picked[q.id])}
                onReveal={() => practiceAction(q.id, (t) => revealExamAnswer(t, q.id))}
              />
            )}
          </li>
        ))}
      </ol>

      <div className="flex flex-col items-center gap-2 pb-12">
        <Button size="lg" className="rounded-full px-10" onClick={confirmSubmit} disabled={submitting}>
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Submit answers"}
        </Button>
        <p className="text-xs text-muted-foreground">
          {practice
            ? "Practice: check each answer and try again until you get it. Your first try is what counts."
            : "Your answers are saved as you go. You can close this page and come back on this device."}
        </p>
        <p className="text-xs text-muted-foreground">Your professor can see how many times you left this page during the exam.</p>
      </div>
    </div>
  );
}

/** Practice mode, under each question: Check, the verdict, retry, and the explanation once it's over. */
function PracticeControls({
  feedback,
  picked,
  busy,
  canReveal,
  onCheck,
  onReveal,
}: {
  feedback: PracticeFeedback | undefined;
  picked: string | undefined;
  busy: boolean;
  canReveal: boolean;
  onCheck: () => void;
  onReveal: () => void;
}) {
  const over = feedback?.status === "solved" || feedback?.status === "revealed";
  if (over) {
    return (
      <div className="space-y-2" data-testid="practice-feedback">
        <p className={`flex items-center gap-1.5 text-sm font-semibold ${feedback.status === "solved" ? "text-emerald-700" : "text-slate-700"}`}>
          {feedback.status === "solved" ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
          {feedback.status === "solved"
            ? feedback.tries === 1
              ? "Correct!"
              : `Correct, on try ${feedback.tries}.`
            : `The answer is: ${feedback.correctAnswer ?? ""}`}
        </p>
        {feedback.explanation && <p className="text-sm text-slate-600 bg-slate-50 rounded-lg p-3">{feedback.explanation}</p>}
      </div>
    );
  }
  const triedPicked = !!picked && !!feedback?.wrong.includes(picked);
  return (
    <div className="flex flex-wrap items-center gap-3" data-testid="practice-feedback">
      <Button size="sm" onClick={onCheck} disabled={!picked || triedPicked || busy}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Check"}
      </Button>
      {feedback?.status === "wrong" && (
        <>
          <span className="text-sm text-rose-600 inline-flex items-center gap-1">
            <XCircle className="h-4 w-4" /> Not quite, try again.
          </span>
          {canReveal && (
            <button type="button" className="text-xs text-slate-500 underline hover:text-primary" onClick={onReveal} disabled={busy}>
              Show answer
            </button>
          )}
        </>
      )}
    </div>
  );
}

function Submitted({ view, token, onNextAttempt }: { view: StudentExamView; token: string; onNextAttempt?: (next: JoinResult) => void }) {
  const result = view.result;
  const attempt = view.attempt;
  const [starting, setStarting] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const tryAgain = async () => {
    setStarting(true);
    setRetryError(null);
    const next = await startNextExamAttempt(token);
    setStarting(false);
    if (next.success && next.data) onNextAttempt?.(next.data);
    else setRetryError(next.error ?? "Couldn't start a new attempt. Try again.");
  };
  return (
    <div className="space-y-6 pb-12">
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 sm:p-8 text-center space-y-3">
        <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
        <h1 className="text-2xl font-bold font-headline text-slate-800">{view.title}</h1>
        {attempt && (
          <p className="text-sm font-medium text-slate-500" data-testid="attempt-label">
            {attemptLabel(attempt.number, attempt.allowed ?? Infinity)}
          </p>
        )}
        <p className="text-slate-600">
          {view.submittedBy === "deadline"
            ? "The exam ended (time ran out or it was closed), so your saved answers were submitted."
            : "Your answers were submitted."}
          {view.submittedAt && <span className="block text-xs text-muted-foreground mt-1">{new Date(view.submittedAt).toLocaleString()}</span>}
        </p>
        {result?.released ? (
          <>
            <p className="text-3xl font-black text-slate-800" data-testid="student-score">
              {formatPoints(result.earned).replace(/ pts?$/, "")} / {formatPoints(result.possible)} · {result.percentage}%
            </p>
            {result.pending > 0 && (
              <p className="text-sm text-amber-700" data-testid="results-grading">
                Your professor is still grading {result.pending === 1 ? "one written answer" : `${result.pending} written answers`}: this score isn&apos;t
                final yet.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-slate-500 flex items-center justify-center gap-1.5" data-testid="results-pending">
            <AlertCircle className="h-4 w-4" /> {result && !result.released ? result.message : "Results aren't available yet."}
          </p>
        )}
        {attempt?.canRetry && onNextAttempt && (
          <div className="pt-2 space-y-1">
            <Button onClick={tryAgain} disabled={starting}>
              {starting && <Loader2 className="h-4 w-4 animate-spin" />}
              Try again
            </Button>
            <p className="text-xs text-muted-foreground">
              {attempt.allowed === null
                ? "You can try as many times as you like."
                : `${attempt.allowed - attempt.number} ${attempt.allowed - attempt.number === 1 ? "attempt" : "attempts"} left.`}
            </p>
          </div>
        )}
        {retryError && (
          <p className="text-sm text-rose-600" role="alert">
            {retryError}
          </p>
        )}
      </div>

      {result?.released && (
        <ol className="space-y-4" aria-label="Your answers">
          {result.questions.map((q, i) => (
            <li key={q.id} className="bg-white rounded-2xl border border-slate-100 p-5 space-y-2" data-testid="result-question">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-semibold text-slate-800">
                  <span className="text-slate-400 mr-1">{i + 1}.</span> {q.question}
                </h2>
                <span
                  className={`text-xs font-semibold whitespace-nowrap ${q.pending ? "text-amber-700" : q.correct ? "text-emerald-700" : q.open && q.earned > 0 ? "text-slate-700" : "text-rose-600"}`}
                >
                  {q.pending ? "Being graded" : `${formatPoints(q.earned).replace(/ pts?$/, "")} / ${formatPoints(q.points)}`}
                </span>
              </div>
              {q.open ? (
                <div className="space-y-2 text-sm">
                  <p className="text-xs font-medium text-muted-foreground">Your answer</p>
                  <p className="whitespace-pre-line rounded-lg border border-slate-100 p-3 text-slate-800">{q.yourAnswer || "Not answered"}</p>
                  {q.criteria && (
                    <ul className="space-y-0.5" aria-label="Rubric">
                      {q.criteria.map((c) => (
                        <li key={c.description} className="flex justify-between gap-3 text-slate-700">
                          <span>{c.description}</span>
                          <span className="text-xs whitespace-nowrap">
                            {formatPoints(c.earned).replace(/ pts?$/, "")} / {formatPoints(c.points)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {q.comment && (
                    <p className="rounded-lg bg-sky-50 p-3 text-slate-700" data-testid="grader-comment">
                      <span className="font-medium">Professor&apos;s comment:</span> {q.comment}
                    </p>
                  )}
                  {q.correctAnswer && (
                    <p className="text-emerald-800">
                      <span className="font-medium">Model answer:</span> {q.correctAnswer}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <p className="flex items-center gap-1.5 text-sm">
                    {q.correct ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-rose-600" />}
                    Your answer: <span className="font-medium">{q.yourAnswer ?? "Not answered"}</span>
                  </p>
                  {q.correctAnswer && !q.correct && (
                    <p className="flex items-center gap-1.5 text-sm text-emerald-800">
                      <Check className="h-4 w-4" /> Correct answer: <span className="font-medium">{q.correctAnswer}</span>
                    </p>
                  )}
                </>
              )}
              {q.explanation && <p className="text-sm text-slate-600 bg-slate-50 rounded-lg p-3">{q.explanation}</p>}
            </li>
          ))}
        </ol>
      )}
      {!result?.released && (
        <p className="text-center text-xs text-muted-foreground">
          <X className="inline h-3 w-3" /> You can close this page. Come back to this link later on this device to see your results.
        </p>
      )}
    </div>
  );
}

/**
 * A written answer. Exam mode: autosaves a moment after the student stops typing (and when they
 * leave the box). Practice mode: Check saves it once and shows the model answer to compare with.
 */
function WrittenAnswer({
  questionNumber,
  maxLength,
  essay,
  initial,
  locked,
  practice,
  busy,
  feedback,
  onSave,
  onCheck,
}: {
  questionNumber: number;
  maxLength: number;
  essay: boolean;
  initial: string;
  locked: boolean;
  practice: boolean;
  busy: boolean;
  feedback: PracticeFeedback | undefined;
  onSave: (text: string) => void;
  onCheck: (text: string) => void;
}) {
  const [text, setText] = useState(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saved = useRef(initial);

  const flush = (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!practice && value !== saved.current) {
      saved.current = value;
      onSave(value);
    }
  };

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <div className="space-y-2">
      <textarea
        aria-label={`Your answer to question ${questionNumber}`}
        value={text}
        maxLength={maxLength}
        disabled={locked}
        onChange={(e) => {
          const value = e.target.value;
          setText(value);
          if (practice) return;
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => flush(value), 800);
        }}
        onBlur={() => flush(text)}
        placeholder={essay ? "Write your answer…" : "Answer in a sentence or two…"}
        className={`w-full rounded-xl border border-slate-200 bg-white p-3 text-sm focus:outline-none focus:ring-1 focus:ring-primary disabled:bg-slate-50 ${essay ? "min-h-[180px]" : "min-h-[80px]"}`}
      />
      <div className="flex items-center justify-between gap-3">
        {practice && !locked ? (
          <Button size="sm" onClick={() => onCheck(text)} disabled={!text.trim() || busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Check"}
          </Button>
        ) : (
          <span />
        )}
        <span className="text-[11px] text-muted-foreground">
          {text.length} / {maxLength}
        </span>
      </div>
      {practice && feedback && (
        <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm" data-testid="practice-feedback">
          <p className="font-semibold text-slate-700">Saved for your professor to grade.</p>
          {feedback.correctAnswer && (
            <p className="text-slate-700">
              <span className="font-medium">Model answer:</span> {feedback.correctAnswer}
            </p>
          )}
          {feedback.explanation && <p className="text-slate-600">{feedback.explanation}</p>}
        </div>
      )}
    </div>
  );
}
