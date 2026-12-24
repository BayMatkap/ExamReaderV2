import type { QuestionResult, Rubric } from './ai';

export type Probe = {
  status: string;
  corners: number[];
  width: number;
  height: number;
  rotation: number;
  contrast: number;
  sharpness: number;
};
export type Attempt = {
  sourceUri?: string;
  original: string;
  aligned?: string;
  reference?: string;
  reading?: string;
  crops?: string[];
  starts?: number[];
  pageMatrix?: number[];
  corners?: number[];
  imageWidth?: number;
  imageHeight?: number;
  regions?: [number, number, number, number][];
  firstFrameMs?: number;
  frameLosses?: number;
  reason?: string;
  status: string;
  page: number;
  decision: 'pending' | 'rejected' | 'accepted' | 'incorrect' | 'retry';
  ms: number;
  mode: 'auto' | 'manual';
  preview: string;
  at: number;
  width: number;
  height: number;
  matrix: number[];
  sharpness: number;
  contrast: number;
  matches: number;
  inliers: number;
};
export type Book = {
  id: string;
  template?: string;
  title: string;
  saved: boolean;
  pages: Attempt[];
  history: Attempt[];
  answerKey?: Record<string, Rubric>;
  aiResults?: Record<string, QuestionResult>;
};

export function addAttempt(book: Book, attempt: Attempt, template?: Book): Book {
  if (
    book.saved ||
    attempt.page < 0 ||
    attempt.page > book.pages.length ||
    book.history.some((a) => a.decision === 'pending') ||
    (book.template && (book.template !== template?.id || !template.pages[attempt.page]))
  ) {
    throw new Error('Geçersiz sayfa');
  }
  const valid =
    attempt.status === 'ok' &&
    (!attempt.pageMatrix || (attempt.pageMatrix.length === 9 && attempt.aligned &&
      (!book.template || (attempt.reference && attempt.reading &&
        attempt.crops?.length === (template?.pages[attempt.page].starts?.length ?? 0))))) &&
    (!book.template || (attempt.aligned && attempt.matrix.length === 9));
  const event: Attempt = { ...attempt, decision: valid ? 'pending' : 'rejected' };
  return { ...book, history: [...book.history, event] };
}

export function markRow(starts: number[], y: number) {
  if (!Number.isFinite(y) || y < 0 || y >= 1) return starts;
  const near = starts.findIndex((row) => Math.abs(row - y) < 0.025);
  return near < 0 ? [...starts, y].sort((a, b) => a - b) : starts.filter((_, i) => i !== near);
}

export function decide(book: Book, decision: 'accepted' | 'incorrect' | 'retry', starts?: number[]): Book {
  const history = book.history.slice();
  const last = history.length - 1;
  if (history[last]?.decision !== 'pending') throw new Error('Onay beklenmiyor');
  const event = { ...history[last], decision, ...(!book.template && starts ? { starts } : {}) };
  history[last] = event;
  const pages = book.pages.slice();
  if (decision === 'accepted') pages[event.page] = event;
  return { ...book, history, pages };
}

export function stats(book: Book) {
  const first = new Map<number, Attempt>();
  for (const a of book.history) if (!first.has(a.page)) first.set(a.page, a);
  const judged = Array.from(first.values()).filter((a) => a.decision !== 'pending');
  return {
    total: judged.length,
    firstGood: judged.filter((a) => a.decision === 'accepted').length,
    wrong: book.history.filter((a) => a.decision === 'incorrect').length,
    retries: book.history.length - first.size,
    mean: Math.round(book.history.reduce((n, a) => n + a.ms, 0) / Math.max(1, book.history.length)),
  };
}

export function project(f: Probe, w: number, h: number, fit = false) {
  const turn = f.rotation % 180 !== 0;
  const width = turn ? f.height : f.width;
  const height = turn ? f.width : f.height;
  const scale = fit ? Math.min(w / width, h / height) : Math.max(w / width, h / height);
  const result: number[] = [];
  for (let i = 0; i < f.corners.length; i += 2) {
    const x = f.corners[i],
      y = f.corners[i + 1];
    const [u, v] =
      f.rotation === 90
        ? [f.height - y, x]
        : f.rotation === 180
        ? [f.width - x, f.height - y]
        : f.rotation === 270
        ? [y, f.width - x]
        : [x, y];
    result.push((w - width * scale) / 2 + u * scale, (h - height * scale) / 2 + v * scale);
  }
  return result;
}

export function visible(points: number[], w: number, h: number) {
  return points.length === 8 && points.every((v, i) => v >= 5 && v <= (i % 2 ? h : w) - 5);
}

export const captureTiming = {
  stableMs: 500,
  minSamples: 3,
  maxSampleGapMs: 300,
  maxFrameAgeMs: 260,
  maxOverlayAgeMs: 550,
  toleranceRatio: .015,
};

// Compare against the first frame in the window to detect gradual drift.
export class Stability {
  anchor: number[] = [];
  count = 0;
  last = -Infinity;
  since = 0;
  fired = false;
  update(points: number[], now: number, tolerance: number) {
    if (now <= this.last) return false;
    if (
      !points.length ||
      now - this.last > captureTiming.maxSampleGapMs ||
      !this.anchor.length ||
      points.some((v, i) => Math.abs(v - this.anchor[i]) > tolerance)
    ) {
      this.anchor = points;
      this.count = 0;
      this.since = now;
    }
    this.last = now;
    if (!points.length || ++this.count < captureTiming.minSamples ||
        now - this.since < captureTiming.stableMs || this.fired) return false;
    this.fired = true;
    return true;
  }
}
