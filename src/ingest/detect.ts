/** 列名からファイル種別を判定する（旧版 detect()） */

export type FileKind =
  | 'air_applicants' | 'air_ads' | 'air_jobs'
  | 'indeed_applicants' | 'indeed_jobs' | 'indeed_daily'
  | 'unknown';
export type Media = 'indeed' | 'air';
export type Dist = 'organic' | 'sponsor' | 'all';

export interface Detected { kind: FileKind; media?: Media; dist?: Dist }

export function detect(headers: string[], name: string): Detected {
  const h = new Set(headers);
  const has = (...a: string[]) => a.every(x => h.has(x));
  const base = String(name).split('/').pop() ?? '';
  const dist: Dist = /^organic_/.test(base) ? 'organic' : /^sponsor_/.test(base) ? 'sponsor' : 'all';
  if (has('応募ID', '応募求人ID')) return { kind: 'air_applicants', media: 'air' };
  if (has('広告番号', 'キャンペーン名')) return { kind: 'air_ads', media: 'air', dist };
  if (has('求人タイトル', '利用金額')) return { kind: 'air_jobs', media: 'air', dist };
  if (has('名前', 'メールアドレス', '職種名')) return { kind: 'indeed_applicants', media: 'indeed' };
  if (has('求人', '参照番号', '表示回数', '応募数')) return { kind: 'indeed_jobs', media: 'indeed' };
  if (has('日付', '表示回数', '応募開始数')) return { kind: 'indeed_daily', media: 'indeed' };
  return { kind: 'unknown' };
}
