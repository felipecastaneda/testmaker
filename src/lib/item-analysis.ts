import type { GradebookAttempt, GradebookQuestion } from "./gradebook";

/**
 * Item analysis (classical test theory) over submitted attempts, online or paper:
 *   difficulty      share of students who got the question right (p)
 *   discrimination  p in the top 27% of total scores minus p in the bottom 27% (D)
 *   choices         how many chose each option, overall and in the top/bottom groups
 * plus flags for questions that look broken, and the exam's reliability (KR-20).
 *
 * Statistics on a handful of students are noise: discrimination and the flags that rely on it
 * need MIN_FOR_STATS submitted attempts.
 */

export const MIN_FOR_STATS = 10;
const GROUP_SHARE = 0.27;

export type ItemFlag = "very_hard" | "very_easy" | "negative_discrimination" | "low_discrimination" | "distractor_beats_key" | "unused_distractor";

export const FLAG_TEXT: Record<ItemFlag, string> = {
  very_hard: "Very hard: fewer than 20% got it right.",
  very_easy: "Very easy: almost everyone got it right.",
  negative_discrimination: "Students with lower scores did better on it than those with higher scores. Check the answer key.",
  low_discrimination: "Barely separates stronger and weaker students.",
  distractor_beats_key: "More top students chose a wrong option than the correct one. The key may be wrong.",
  unused_distractor: "A wrong option nobody chose: it isn't doing its job.",
};

/** Flags that most often mean the question or its key needs fixing. */
export const SERIOUS_FLAGS: ItemFlag[] = ["negative_discrimination", "distractor_beats_key"];

export interface ChoiceStats {
  option: string;
  isKey: boolean;
  count: number;
  upper: number;
  lower: number;
}

export interface ItemStats {
  questionId: string;
  /** Submitted attempts considered. */
  n: number;
  /** 0–1, or null with no submissions. */
  difficulty: number | null;
  /** −1…1, or null with fewer than MIN_FOR_STATS submissions. */
  discrimination: number | null;
  choices: ChoiceStats[];
  blank: number;
  flags: ItemFlag[];
}

export interface ExamStats {
  n: number;
  meanPercent: number | null;
  medianPercent: number | null;
  /** KR-20, or null with too few attempts or no variance. */
  reliability: number | null;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

function groups(attempts: GradebookAttempt[]): { upper: Set<string>; lower: Set<string> } {
  const ranked = [...attempts].sort((a, b) => (b.grade!.earned / (b.grade!.possible || 1)) - (a.grade!.earned / (a.grade!.possible || 1)));
  const size = Math.max(1, Math.round(ranked.length * GROUP_SHARE));
  return {
    upper: new Set(ranked.slice(0, size).map((a) => a.id)),
    lower: new Set(ranked.slice(-size).map((a) => a.id)),
  };
}

export function analyzeItems(questions: GradebookQuestion[], attempts: GradebookAttempt[]): { items: ItemStats[]; exam: ExamStats } {
  const done = attempts.filter((a) => a.status === "submitted" && a.grade);
  const n = done.length;
  const enough = n >= MIN_FOR_STATS;
  const { upper, lower } = n ? groups(done) : { upper: new Set<string>(), lower: new Set<string>() };

  const items = questions.map((q): ItemStats => {
    // Score on this question, 0–1: right/wrong for choice questions; for written answers the share of
    // points given, counting only graded ones (a pending answer isn't a wrong one).
    const score = (a: GradebookAttempt): number | null => {
      const g = a.grade!.perQuestion[q.id];
      if (!q.open) return g?.correct ? 1 : 0;
      return g?.status === "graded" && q.points > 0 ? g.points / q.points : null;
    };
    const mean = (list: GradebookAttempt[]) => {
      const scores = list.map(score).filter((s): s is number => s !== null);
      return scores.length ? scores.reduce((s, x) => s + x, 0) / scores.length : null;
    };
    const difficulty = n ? mean(done) : null;
    const upperAttempts = done.filter((a) => upper.has(a.id));
    const lowerAttempts = done.filter((a) => lower.has(a.id));
    const upperMean = mean(upperAttempts);
    const lowerMean = mean(lowerAttempts);
    const discrimination = enough && upperMean !== null && lowerMean !== null ? round2(upperMean - lowerMean) : null;

    const choices = q.options.map((option) => ({
      option,
      isKey: option === q.correctAnswer || q.accepted.includes(option) || q.accepted.includes("*"),
      count: done.filter((a) => a.answers[q.id] === option).length,
      upper: upperAttempts.filter((a) => a.answers[q.id] === option).length,
      lower: lowerAttempts.filter((a) => a.answers[q.id] === option).length,
    }));
    const blank = done.filter((a) => a.answers[q.id] === undefined).length;

    const flags: ItemFlag[] = [];
    const fullCredit = q.accepted.includes("*");
    if (difficulty !== null && n >= 5 && !fullCredit) {
      if (difficulty < 0.2) flags.push("very_hard");
      if (difficulty > 0.95) flags.push("very_easy");
    }
    if (discrimination !== null && !fullCredit) {
      if (discrimination < 0) flags.push("negative_discrimination");
      else if (discrimination < 0.1 && difficulty !== null && difficulty <= 0.95) flags.push("low_discrimination");
      const keyUpper = Math.max(0, ...choices.filter((c) => c.isKey).map((c) => c.upper));
      if (choices.some((c) => !c.isKey && c.upper > keyUpper)) flags.push("distractor_beats_key");
    }
    if (enough && choices.length > 2 && choices.some((c) => !c.isKey && c.count === 0)) flags.push("unused_distractor");

    return { questionId: q.id, n, difficulty: difficulty === null ? null : round2(difficulty), discrimination, choices, blank, flags };
  });

  return { items, exam: examStats(questions, done) };
}

function examStats(questions: GradebookQuestion[], done: GradebookAttempt[]): ExamStats {
  const n = done.length;
  if (!n) return { n, meanPercent: null, medianPercent: null, reliability: null };
  const percents = done.map((a) => (a.grade!.possible ? (a.grade!.earned / a.grade!.possible) * 100 : 0)).sort((a, b) => a - b);
  const mean = percents.reduce((s, x) => s + x, 0) / n;
  const median = n % 2 ? percents[(n - 1) / 2] : (percents[n / 2 - 1] + percents[n / 2]) / 2;

  // KR-20 on right/wrong per question.
  let reliability: number | null = null;
  // KR-20 is for right/wrong items: choice questions only.
  const choice = questions.filter((q) => !q.open);
  const k = choice.length;
  if (n >= MIN_FOR_STATS && k >= 2) {
    const totals = done.map((a) => choice.filter((q) => a.grade!.perQuestion[q.id]?.correct).length);
    const avg = totals.reduce((s, x) => s + x, 0) / n;
    const variance = totals.reduce((s, x) => s + (x - avg) ** 2, 0) / n;
    if (variance > 0) {
      const pq = choice.reduce((s, q) => {
        const p = done.filter((a) => a.grade!.perQuestion[q.id]?.correct).length / n;
        return s + p * (1 - p);
      }, 0);
      reliability = round2((k / (k - 1)) * (1 - pq / variance));
    }
  }
  return { n, meanPercent: Math.round(mean), medianPercent: Math.round(median), reliability };
}

/** Plain-language reading of KR-20 for professors. */
export function reliabilityLabel(r: number): string {
  if (r >= 0.8) return "high";
  if (r >= 0.6) return "acceptable";
  return "low: scores may depend a lot on luck";
}
