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
  contentId?: string;
  original: string;
  aligned?: string;
  reference?: string;
  reading?: string;
  crops?: string[];
  cropStarts?: number[];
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
  aiStarted?: boolean;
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
  return appendAttempts(book, [attempt], template);
}

export function addStudentScan(book: Book, attempts: Attempt[], targets: number[], template: Book): Book {
  if (book.template !== template.id || !template.saved || !attempts.length || attempts.length > targets.length ||
      book.history.some((a) => a.decision === 'pending') || new Set(targets).size !== targets.length ||
      targets.some((page, i) => !template.pages[page] || (i > 0 && page <= targets[i - 1])) ||
      attempts.some((attempt, i) => attempt.page !== targets[i])) {
    throw new Error('Tarama sayfaları sınav şablonuyla uyuşmuyor.');
  }
  return appendAttempts({ ...book, saved: false }, attempts, template);
}

function appendAttempts(book: Book, attempts: Attempt[], template?: Book): Book {
  const sources = new Map<string, number>();
  for (const page of book.pages) {
    if (page.contentId) sources.set(page.contentId, page.page);
  }
  const events = attempts.map((attempt): Attempt => {
    const id = attempt.contentId;
    if (book.template && id && sources.has(id) && sources.get(id) !== attempt.page) {
      return { ...attempt, status: 'mismatch', reason: 'duplicate', decision: 'rejected' };
    }
    if (id) sources.set(id, attempt.page);
    return { ...attempt, decision: validAttempt(attempt, template?.pages[attempt.page]) ? 'pending' : 'rejected' };
  });
  return { ...book, history: [...book.history, ...events] };
}

function validAttempt(attempt: Attempt, blank?: Attempt) {
  if (blank && attempt.status === 'review') return !!attempt.original;
  return (
    attempt.status === 'ok' &&
    (!blank || attempt.preview !== 'mlkit' || !!attempt.pageMatrix) &&
    (!attempt.pageMatrix || (attempt.pageMatrix.length === 9 && attempt.aligned &&
      (!blank || (attempt.reference && attempt.reading &&
        attempt.crops?.length === (blank.starts?.length ?? 0))))) &&
    (!blank || (attempt.aligned && attempt.matrix?.length === 9))
  );
}

export function canReviewScan(attempt: Attempt) {
  return attempt.preview === 'mlkit' && !!attempt.original &&
    attempt.reason !== 'duplicate' && attempt.reason !== 'wrongPage' &&
    ['mismatch', 'alignment', 'detail', 'template'].includes(attempt.status);
}

export function reviewExistingScan(attempt: Attempt, blank?: Attempt): Attempt {
  const starts = attempt.starts?.length ? [...attempt.starts]
    : attempt.cropStarts?.length ? [...attempt.cropStarts]
    : blank?.starts?.length ? [...blank.starts] : undefined;
  return { ...attempt, status: 'review', aligned: attempt.original, ...(starts ? { starts } : {}) };
}

export function effectiveStarts(page: Attempt, blank: Attempt) {
  const expected = blank.starts ?? [];
  if (page.status === 'review' && expected.length > 0 && page.starts?.length === expected.length) {
    return page.starts;
  }
  return expected;
}

export function manualCropsVerified(page: Attempt, blank: Attempt) {
  if (page.status !== 'review') return true;
  const expected = blank.starts ?? [];
  if (!expected.length) return true;
  return page.starts?.length === expected.length && cropsMatch(page, page.starts);
}

export function updateManualCrops(book: Book, pageIndex: number, starts: number[], crops: string[]): Book {
  const current = book.pages.find(page => page.page === pageIndex);
  if (!current || current.status !== 'review') throw new Error('Kırpım güncellemesi yalnız manuel onaylı sayfalar içindir.');
  const updated: Attempt = {
    ...current,
    aligned: current.aligned || current.original,
    starts: [...starts],
    crops: [...crops],
    cropStarts: [...starts],
  };
  const pages = book.pages.map(page => page.page === pageIndex ? updated : page);
  const history = book.history.slice();
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].page === pageIndex && history[i].decision === 'accepted' && history[i].original === current.original) {
      history[i] = updated;
      break;
    }
  }
  return { ...book, pages, history };
}

export function cropsMatch(page: Attempt, starts: number[]) {
  return page.crops?.length === starts.length && starts.every((row, i) => page.cropStarts?.[i] === row);
}

export function markRow(starts: number[], y: number) {
  if (!Number.isFinite(y) || y < 0 || y >= 1) return starts;
  const near = starts.findIndex((row) => Math.abs(row - y) < 0.025);
  return near < 0 ? [...starts, y].sort((a, b) => a - b) : starts.filter((_, i) => i !== near);
}

export function decide(
  book: Book,
  decision: 'accepted' | 'incorrect' | 'retry',
  starts?: number[],
  crops?: string[],
): Book {
  const history = book.history.slice();
  const index = history.findIndex(a => a.decision === 'pending');
  if (index < 0) throw new Error('Onay beklenmiyor');
  const current = history[index];
  const keepStarts = !!starts && (!book.template || current.status === 'review');
  const event: Attempt = {
    ...current,
    decision,
    ...(keepStarts ? { starts: [...starts!] } : {}),
    ...(book.template && current.status === 'review' && crops && starts
      ? { crops: [...crops], cropStarts: [...starts] }
      : {}),
  };
  history[index] = event;
  const pages = decision === 'accepted'
    ? [...book.pages.filter(page => page.page !== event.page), event].sort((a, b) => a.page - b.page)
    : book.pages;
  return { ...book, history, pages };
}

export function studentPages(work: Book, template: Book) {
  const latest = new Map(work.history.map(attempt => [attempt.page, attempt]));
  const approved = new Map(work.pages.map(attempt => [attempt.page, attempt]));
  return template.pages.map((_, page) => {
    const event = latest.get(page);
    const accepted = approved.get(page);
    return { page, latest: event, approved: accepted,
      ready: event?.decision === 'accepted' && accepted?.decision === 'accepted' && event.original === accepted.original };
  });
}

export function studentReady(work: Book, template: Book) {
  const expected = template.pages.length;
  const ids = work.pages.flatMap(attempt => attempt.contentId ? [attempt.contentId] : []);
  return work.template === template.id && template.saved && expected > 0 && work.pages.length === expected &&
    new Set(ids).size === ids.length &&
    new Set(work.pages.map(attempt => attempt.original)).size === expected &&
    !work.history.some(attempt => attempt.decision === 'pending') &&
    work.pages.every((attempt, i) => attempt.page === i && !!(attempt.aligned || attempt.original) &&
      (attempt.status === 'ok' || attempt.status === 'review')) &&
    studentPages(work, template).every(page => page.ready);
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
