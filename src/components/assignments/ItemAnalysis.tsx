"use client";

import { AlertTriangle, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { GradebookAttempt, GradebookQuestion } from "@/lib/gradebook";
import { analyzeItems, FLAG_TEXT, MIN_FOR_STATS, reliabilityLabel, SERIOUS_FLAGS, type ItemStats } from "@/lib/item-analysis";

interface ItemAnalysisProps {
  questions: GradebookQuestion[];
  attempts: GradebookAttempt[];
  canEdit: boolean;
  onRegrade: (q: GradebookQuestion) => void;
}

const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);

/** Per-question statistics: how hard, how well it separates students, which options attracted them. */
export function ItemAnalysis({ questions, attempts, canEdit, onRegrade }: ItemAnalysisProps) {
  const { items, exam } = analyzeItems(questions, attempts);
  if (!exam.n) return <p className="text-sm text-slate-500 py-6 text-center">Statistics appear once students have submitted.</p>;
  const serious = items.filter((s) => s.flags.some((f) => SERIOUS_FLAGS.includes(f))).length;

  return (
    <div className="space-y-4" data-testid="item-analysis">
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-700">
        <span>
          {exam.n} submitted · average {exam.meanPercent}% · median {exam.medianPercent}%
        </span>
        {exam.reliability !== null && (
          <span title="KR-20: how consistently the exam measures. Above 0.7 is usual for classroom tests." data-testid="reliability">
            Reliability {exam.reliability.toFixed(2)} ({reliabilityLabel(exam.reliability)})
          </span>
        )}
      </div>
      {exam.n < MIN_FOR_STATS && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Info className="h-3.5 w-3.5" /> With fewer than {MIN_FOR_STATS} submissions, only difficulty is shown: the other statistics would be noise.
        </p>
      )}
      {serious > 0 && (
        <p className="flex items-center gap-1.5 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2" data-testid="item-warning">
          <AlertTriangle className="h-4 w-4" /> {serious} {serious === 1 ? "question looks" : "questions look"} off: check {serious === 1 ? "its" : "their"} answer key.
        </p>
      )}
      <ol className="space-y-3">
        {items.map((s, i) => (
          <ItemRow key={s.questionId} index={i} q={questions.find((q) => q.id === s.questionId)!} stats={s} canEdit={canEdit} onRegrade={onRegrade} />
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">
        Difficulty: share who got it right. Discrimination: how much better the top 27% of students did than the bottom 27% (above 0.3 is good; below 0
        usually means a wrong key). Bars show who chose each option; the correct one is green.
      </p>
    </div>
  );
}

function ItemRow({ index, q, stats, canEdit, onRegrade }: { index: number; q: GradebookQuestion; stats: ItemStats; canEdit: boolean; onRegrade: (q: GradebookQuestion) => void }) {
  const max = Math.max(1, ...stats.choices.map((c) => c.count), stats.blank);
  const serious = stats.flags.some((f) => SERIOUS_FLAGS.includes(f));
  return (
    <li className={`rounded-xl border p-4 space-y-3 ${serious ? "border-amber-300 bg-amber-50/40" : "border-slate-100"}`} data-testid="item-row">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-sm font-medium text-slate-800 min-w-0">
          <span className="text-slate-400 mr-1">Q{index + 1}.</span> {q.question}
        </p>
        <div className="flex items-center gap-3 text-xs whitespace-nowrap">
          <span title="Share of students who got it right" data-testid="item-difficulty">
            Difficulty <span className="font-semibold">{pct(stats.difficulty)}</span>
          </span>
          <span title="Top 27% minus bottom 27%" data-testid="item-discrimination">
            Discrimination{" "}
            <span className={`font-semibold ${stats.discrimination !== null && stats.discrimination < 0 ? "text-rose-600" : ""}`}>
              {stats.discrimination === null ? "–" : stats.discrimination.toFixed(2)}
            </span>
          </span>
          {canEdit && (
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => onRegrade(q)}>
              Regrade
            </Button>
          )}
        </div>
      </div>
      <div className="grid gap-1">
        {stats.choices.map((c) => (
          <div key={c.option} className="grid grid-cols-[minmax(0,1fr)_120px_36px] items-center gap-2 text-xs">
            <span className={`truncate ${c.isKey ? "font-semibold text-emerald-800" : "text-slate-600"}`} title={c.option}>
              {c.option}
            </span>
            <span className="h-2 rounded bg-slate-100 overflow-hidden">
              <span className={`block h-full ${c.isKey ? "bg-emerald-500" : "bg-slate-400"}`} style={{ width: `${(c.count / max) * 100}%` }} />
            </span>
            <span className="text-right tabular-nums text-slate-600" title={`Top group: ${c.upper} · bottom group: ${c.lower}`}>
              {c.count}
            </span>
          </div>
        ))}
        {stats.blank > 0 && (
          <div className="grid grid-cols-[minmax(0,1fr)_120px_36px] items-center gap-2 text-xs text-slate-400">
            <span>No answer</span>
            <span className="h-2 rounded bg-slate-100 overflow-hidden">
              <span className="block h-full bg-slate-300" style={{ width: `${(stats.blank / max) * 100}%` }} />
            </span>
            <span className="text-right tabular-nums">{stats.blank}</span>
          </div>
        )}
      </div>
      {stats.flags.length > 0 && (
        <ul className="space-y-0.5">
          {stats.flags.map((f) => (
            <li key={f} className={`text-xs ${SERIOUS_FLAGS.includes(f) ? "text-amber-800 font-medium" : "text-slate-500"}`} data-testid={`flag-${f}`}>
              {FLAG_TEXT[f]}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
