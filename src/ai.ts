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
export type Rubric = { answer: string; max: number };
export type Reading = { status: 'read' | 'blank' | 'uncertain'; text: string };
export type QuestionResult = Reading & {
  id: string; source: string; rubric?: Rubric; score: number | null; note: string;
  readProfile?: string;
  gradeProfile?: string;
};
type Page = {
  decision?: string; status: string; aligned?: string;
  pageMatrix?: number[]; crops?: string[]; starts?: number[];
};
export const questionId = (page: number, question: number) => `S${page+1}·${question+1}`;
export function questionsFor(pages: Page[], template: Page[]) {
  if (!template.length || pages.length !== template.length)
    throw new Error('Önce tüm sayfaların hizalamasını onaylayın.');
  return pages.flatMap((page, i) => {
    const count = template[i].starts?.length || 0;
    if (!count || page.decision !== 'accepted' || page.status !== 'ok' || !page.aligned ||
        page.pageMatrix?.length !== 9 || page.crops?.length !== count)
      throw new Error(`Sayfa ${i+1} için soru işaretli şablon ve onaylı kırpımlar gerekli.`);
    return page.crops.map((source, q) => ({ id: questionId(i,q), source }));
  });
}
export function scoreProposal(score: unknown, max: number, review: unknown): number | null {
  return review === false && typeof score === 'number' && Number.isFinite(score) &&
    score >= 0 && score <= max ? score : null;
}
