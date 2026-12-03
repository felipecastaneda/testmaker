/**
 * Figures from uploaded documents (pure parts, shared by the browser, server and tests).
 * A figure is a picture found on a page/slide that the AI may write a question about; a question
 * that uses one is saved with it as its image.
 */

export const MAX_FIGURES = 12;
/** Figures sent with one generation batch. */
export const MAX_FIGURES_PER_BATCH = 6;
/** Longest side of a figure as sent to the AI and attached to questions. */
export const FIGURE_SIDE = 1024;
/** Smaller pictures are icons or decoration. */
export const MIN_FIGURE_SIDE = 120;
/** A picture covering more of the page than this is a background. */
export const MAX_PAGE_SHARE = 0.7;
/** Anything on this many pages/slides or more is a logo or template decoration. */
export const REPEATED_ON_PAGES = 3;

/** A figure ready to send: id ("f1"…), its page, and a JPEG (base64, no data: prefix). */
export interface DocumentFigure {
  id: string;
  page: number;
  base64: string;
  width: number;
  height: number;
}

export interface FigureCandidate {
  page: number;
  top: number;
  pageShare: number;
  width: number;
  height: number;
  /** Fingerprint of the picture's content (equal pictures, equal hash). */
  hash: string;
}

/** Which candidates are real figures, in reading order (page, then top to bottom). Returns their indexes. */
export function selectFigures(candidates: FigureCandidate[]): number[] {
  const pagesByHash = new Map<string, Set<number>>();
  candidates.forEach((c) => pagesByHash.set(c.hash, (pagesByHash.get(c.hash) ?? new Set()).add(c.page)));
  const seen = new Set<string>();
  return candidates
    .map((c, i) => ({ c, i }))
    .sort((a, b) => a.c.page - b.c.page || a.c.top - b.c.top)
    .filter(({ c }) => {
      if (Math.min(c.width, c.height) < MIN_FIGURE_SIDE) return false;
      if (c.pageShare > MAX_PAGE_SHARE) return false;
      if ((pagesByHash.get(c.hash)?.size ?? 0) >= REPEATED_ON_PAGES) return false;
      if (seen.has(c.hash)) return false; // the same picture again: keep the first
      seen.add(c.hash);
      return true;
    })
    .slice(0, MAX_FIGURES)
    .map(({ i }) => i);
}

/** Pages a chunk of document text covers, from its "--- Page N ---" / "--- Slide N ---" markers. */
export function pagesInChunk(chunk: string): Set<number> {
  const pages = new Set<number>();
  for (const m of chunk.matchAll(/^--- (?:Page|Slide) (\d+) ---$/gm)) pages.add(Number(m[1]));
  return pages;
}

/** Figures for one chunk of text (those on its pages), at most MAX_FIGURES_PER_BATCH. */
export function figuresForChunk<T extends { page: number }>(figures: T[], chunk: string): T[] {
  const pages = pagesInChunk(chunk);
  return figures.filter((f) => pages.has(f.page)).slice(0, MAX_FIGURES_PER_BATCH);
}

/** How many questions in a batch of `count` may use figures: about a third, at least 1. */
export const figureQuestionLimit = (count: number, figures: number) => (figures ? Math.min(figures, Math.max(1, Math.round(count / 3))) : 0);

/**
 * Across all batches: keep at most one question per figure and about a third of the test; questions
 * beyond that which depend on a figure are dropped (they'd refer to a picture they don't have).
 */
export function limitFigureQuestions<T extends { figure?: { id: string } }>(questions: T[], total: number): T[] {
  const max = Math.max(1, Math.round(total / 3));
  const used = new Set<string>();
  return questions.filter((q) => {
    if (!q.figure) return true;
    if (used.has(q.figure.id) || used.size >= max) return false;
    used.add(q.figure.id);
    return true;
  });
}

/**
 * Give each figure to exactly one batch: batches on the same chunk (one per model) share its
 * figures round-robin, so two models never both write a question about the same figure.
 */
export function assignFigures<B extends { chunkIndex: number }, F extends { page: number }>(batches: B[], chunks: string[], figures: F[]): Map<B, F[]> {
  const out = new Map<B, F[]>();
  chunks.forEach((chunk, chunkIndex) => {
    const sharing = batches.filter((b) => b.chunkIndex === chunkIndex);
    const pages = pagesInChunk(chunk);
    const onChunk = figures.filter((f) => pages.has(f.page));
    sharing.forEach((b, k) => out.set(b, onChunk.filter((_, j) => j % sharing.length === k).slice(0, MAX_FIGURES_PER_BATCH)));
  });
  return out;
}
