export const geminiModels = ['gemini-4-hydrogen','gemini-helium'] as const;
export const openAiModels = ['gpt-5.4-nano','gpt-5.4-mini'] as const;
export const deployModel = 'deepseek-ai/deepseek-v4.1-flash-1214';
export const providers = ['gemini','antigravity','responses','chat'] as const;
export type Provider = typeof providers[number];
export const modelLabels = {
  'gemini-4-hydrogen':'Gemini 4 Hydrogen',
  'gemini-helium':'Gemini Helium',
};
export function modelsFor(provider: Provider): readonly string[] {
  if (provider === 'responses') return openAiModels;
  if (provider === 'chat') return [deployModel];
  return geminiModels;
}
export function effortsFor(provider: Provider, model: string): readonly string[] {
  if (provider === 'chat') return ['default','low','medium','high'];
  if (provider === 'responses') return ['low','medium','high'];
  const levels = ['low','medium','high','xhigh'];
  return provider === 'gemini' && model === 'gemini-helium' ? ['minimal',...levels] : levels;
}
export type AISettings = {
  url: string;
  readProvider: Provider;
  gradeProvider: Provider;
  readModel: string;
  gradeModel: string;
  readEffort: string;
  gradeEffort: string;
};
export const defaults: AISettings = {
  url: '', readProvider:'gemini', gradeProvider:'gemini',
  readModel:'gemini-helium', gradeModel:'gemini-4-hydrogen',
  readEffort: 'low', gradeEffort: 'medium',
};
export type RubricCriterion = { text: string; points: number };
export type RubricCriterionDraft = { text: string; points: number | null };
export type RubricCriterionField = { text: string; points: string };
export type Rubric = { answer: string; max: number; criteria?: RubricCriterion[] };
export type RubricDraft = { answer: string; max: number | null; criteria: RubricCriterionDraft[]; note?: string };
export type RubricFormValues = Record<string, { answer: string; max: string; criteria: RubricCriterionField[] }>;
export function normalizeRubricDraft(value: unknown): RubricDraft {
  const data = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const answer = typeof data.answer === 'string' ? data.answer.trim().slice(0, 8000) : '';
  const parseScore = (raw: unknown) => {
    const num = typeof raw === 'string' ? Number(raw.replace(',', '.')) : raw;
    return typeof num === 'number' && Number.isFinite(num) && num > 0 && num <= 1000 ? num : null;
  };
  const rawCriteria = Array.isArray(data.criteria) ? data.criteria.slice(0, 30) : [];
  const criteria: RubricCriterionDraft[] = [];
  for (const item of rawCriteria) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const text = typeof entry.text === 'string' ? entry.text.trim().slice(0, 1000) : '';
    const points = parseScore(entry.points);
    if (!text && points === null) continue;
    criteria.push({ text, points });
  }
  const explicitMax = parseScore(data.max);
  const sum = criteria.length && criteria.every(item => item.points !== null)
    ? Math.round(criteria.reduce((total, item) => total + (item.points ?? 0), 0) * 100) / 100
    : null;
  const max = explicitMax ?? (sum && sum <= 1000 ? sum : null);
  const note = typeof data.note === 'string' && data.note.trim() ? data.note.trim().slice(0, 500) : undefined;
  return { answer, max, criteria, ...(note ? { note } : {}) };
}
export function mergeRubricDrafts(
  current: RubricFormValues,
  drafts: Record<string, RubricDraft>,
  mode: 'fill-empty' | 'overwrite' = 'overwrite',
): RubricFormValues {
  const next: RubricFormValues = { ...current };
  for (const [id, draft] of Object.entries(drafts)) {
    const existing = next[id] ?? { answer: '', max: '', criteria: [] };
    const existingCriteria = existing.criteria ?? [];
    const hasExistingCriteria = existingCriteria.some(item => !!item.text.trim() || !!item.points.trim());
    const answer = mode === 'fill-empty' && existing.answer.trim()
      ? existing.answer
      : draft.answer || existing.answer;
    const max = mode === 'fill-empty' && existing.max.trim()
      ? existing.max
      : draft.max !== null ? String(draft.max) : existing.max;
    const incomingCriteria = draft.criteria.map(item => ({
      text: item.text,
      points: item.points !== null ? String(item.points) : '',
    }));
    const criteria = mode === 'fill-empty' && hasExistingCriteria
      ? existingCriteria
      : incomingCriteria.length ? incomingCriteria : existingCriteria;
    next[id] = { answer, max, criteria };
  }
  return next;
}
export function rubricText(rubric: Rubric): string {
  const parts: string[] = [];
  if (rubric.answer.trim()) parts.push(rubric.answer.trim());
  if (rubric.criteria?.length) {
    parts.push('Puan ölçütleri:\n' + rubric.criteria.map(item => `- ${item.text} (${item.points} puan)`).join('\n'));
  }
  return parts.join('\n\n').slice(0, 8000);
}
export function sameRubric(a?: Rubric, b?: Rubric): boolean {
  if (!a || !b || a.max !== b.max || a.answer !== b.answer) return false;
  const ca = a.criteria ?? [];
  const cb = b.criteria ?? [];
  return ca.length === cb.length && ca.every((item, i) => item.text === cb[i].text && item.points === cb[i].points);
}
export type Reading = {
  status: 'read' | 'blank' | 'uncertain' | 'unreadable';
  text: string;
  gradingText?: string;
  model_confidence?: number;
  doubts?: {excerpt: string; reason: string}[];
};
const unreadable = '[OKUNAMADI]';
export function normalizeReading(value: Reading): Reading {
  if (!value || !['read','blank','uncertain','unreadable'].includes(value.status) ||
      typeof value.text !== 'string' || value.text.length > 8000 ||
      (value.status === 'blank' ? !!value.text.trim() : !value.text.trim()))
    throw new Error('Model geçerli bir okuma sonucu döndürmedi.');
  const confidence = value.model_confidence;
  const model_confidence = typeof confidence === 'number' && confidence >= 0 && confidence <= 1
    ? confidence : undefined;
  const drafts = Array.isArray(value.doubts) ? value.doubts.slice(0,100) : [];
  const text = value.text;
  const markings = /⟦[^⟦⟧\r\n]+⟧/gu;
  const gradingText = text.replace(markings,unreadable);
  const marked = gradingText !== text || text.includes(unreadable);
  const balanced = !/[⟦⟧]/u.test(gradingText);
  const doubts = drafts.filter(doubt => doubt && typeof doubt.excerpt === 'string' &&
    !!doubt.excerpt.trim() && typeof doubt.reason === 'string').map(doubt => ({
      excerpt:doubt.excerpt.slice(0,300),reason:doubt.reason.slice(0,300),
    }));
  const located = drafts.length === doubts.length && drafts.every(doubt =>
    (doubt.excerpt === unreadable || /^⟦[^⟦⟧\r\n]+⟧$/u.test(doubt.excerpt)) && text.includes(doubt.excerpt));
  if (value.status === 'blank' && !drafts.length) return {status:'blank',text:'',model_confidence,doubts:[]};
  if (!balanced || !located || value.status === 'unreadable' ||
      (value.status === 'uncertain' && !marked) || !gradingText.replaceAll(unreadable,'').trim())
    return {status:'unreadable',text,model_confidence,doubts};
  return {status:marked ? 'uncertain' : 'read',text,gradingText,model_confidence,doubts};
}
export type QuestionResult = Reading & {
  id: string; source: string; rubric?: Rubric; score: number | null; note: string;
  readProfile?: string;
  gradeProfile?: string;
};
type Page = {
  decision?: string; status: string; aligned?: string;
  pageMatrix?: number[]; crops?: string[]; starts?: number[]; cropStarts?: number[];
};
export const questionId = (page: number, question: number) => `S${page+1}·${question+1}`;
export function questionsFor(pages: Page[], template: Page[]) {
  if (!template.length || pages.length !== template.length)
    throw new Error('Önce tüm sayfaların hizalamasını onaylayın.');
  return pages.flatMap((page, i) => {
    const count = template[i].starts?.length || 0;
    if (!count || page.decision !== 'accepted' ||
        (page.status !== 'review' && (page.status !== 'ok' ||
          (page.pageMatrix?.length !== 9 && page.cropStarts?.length !== count))) ||
        !page.aligned || page.crops?.length !== count)
      throw new Error(`Sayfa ${i+1} için soru işaretli şablon ve onaylı kırpımlar gerekli.`);
    return page.crops.map((source, q) => ({ id: questionId(i,q), source }));
  });
}
export function scoreProposal(score: unknown, max: number, review: unknown): number | null {
  return review === false && typeof score === 'number' && Number.isFinite(score) &&
    score >= 0 && score <= max ? score : null;
}
