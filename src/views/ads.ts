/**
 * 求人広告運用ビューの表データ（旧版 vAd() の移植）。
 * ここでは並べ替え・絞り込みだけを行い、計算式は src/metrics/ を使う。
 */
import type { IngestStore } from '../ingest/store';
import type { AdTotals, AirAd } from '../ingest/parsers';
import { matchApplicants } from '../ingest/parsers';
import { month, monthList, weekStart } from '../ingest/util';
import { div, groupBy, rates, total } from '../metrics/ad';

export type MediaKey = 'indeed' | 'air';
export const MEDIA_LABEL: Record<MediaKey, string> = { indeed: 'Indeed', air: 'Airワーク' };
/** 集計の起点月（DESIGN.md 3章） */
export const START_MONTH = '2026-11';

/** 選べる月（起点〜データの最終月または今月）。新しい順 */
export function monthOptions(s: IngestStore, now: string): string[] {
  const ms = new Set<string>([now]);
  for (const r of s.indeedDaily.values()) ms.add(month(r.date));
  for (const r of s.airAds.values()) ms.add(month(r.date));
  for (const r of s.jobs.values()) ms.add(month(r.from));
  for (const r of s.indeedApplicants.values()) ms.add(month(r.date));
  for (const r of s.airApplicants.values()) ms.add(month(r.date));
  const max = [...ms].filter(Boolean).sort().pop()!;
  return monthList(START_MONTH, max > now ? max : now).reverse();
}

/**
 * 月内の媒体の日次行。Indeed＝日次レポート、Airワーク＝広告別（配信区分 all）のうち期間が月内に収まるもの。
 * Airワークの期間集計（月をまたぐもの）は月次合計に入れない（DESIGN.md 4章）。
 */
export function mediaRows(s: IngestStore, media: MediaKey, m: string): (AdTotals & { date: string })[] {
  if (media === 'indeed') return [...s.indeedDaily.values()].filter(r => month(r.date) === m);
  return [...s.airAds.values()].filter(r => r.dist === 'all' && month(r.from) === m && month(r.to) === m);
}

export interface TotalsRow extends AdTotals { key: string; ctr: number | null; ar: number | null; cpa: number | null }
const withRates = (key: string, t: AdTotals): TotalsRow => {
  const r = rates(t);
  return { key, ...t, ctr: r.ctr, ar: r.ar, cpa: r.cpa };
};

/** 週次表（月曜始まり）。月をまたぐ週はこの月に含まれる日だけ */
export function weekly(s: IngestStore, media: MediaKey, m: string): { weeks: TotalsRow[]; total: TotalsRow } {
  const rows = mediaRows(s, media, m);
  const g = groupBy(rows, r => weekStart(r.date));
  return { weeks: Object.keys(g).sort().map(k => withRates(k, g[k])), total: withRates('月合計', total(rows)) };
}

export interface JobRow extends AdTotals { id: string; client: string; title: string; cpa: number | null; matched: number }

/** Indeed 求人別（費用順）と、応募者名簿の紐付け人数 */
export function indeedJobRows(s: IngestStore, m: string): JobRow[] {
  const jobs = [...s.jobs.values()].filter(j => j.media === 'indeed' && month(j.from) === m).sort((a, b) => b.cost - a.cost);
  const apps = [...s.indeedApplicants.values()].filter(a => month(a.date) === m);
  const cnt: Record<string, number> = {};
  if (jobs.length) for (const x of matchApplicants(apps, jobs).res) if (x.job) cnt[x.job.id] = (cnt[x.job.id] ?? 0) + 1;
  return jobs.map(j => ({
    id: j.id, client: j.client, title: j.title,
    imp: j.imp, clk: j.clk, st: j.st, app: j.app, cost: j.cost,
    cpa: div(j.cost, j.app), matched: cnt[j.id] ?? 0,
  }));
}

/** クライアント別（費用順） */
export function clientRows(jobs: JobRow[]): TotalsRow[] {
  const g = groupBy(jobs, j => j.client);
  return Object.entries(g).sort((a, b) => b[1].cost - a[1].cost).map(([k, t]) => withRates(k, t));
}

/** Airワーク 広告別（期間集計）。最新の期間だけをキャンペーン別に */
export function airPeriodReport(s: IngestStore): { period: string; rows: TotalsRow[]; total: TotalsRow } | null {
  const reps: Record<string, AirAd[]> = {};
  for (const r of s.airAds.values()) if (r.dist === 'all') (reps[`${r.from}〜${r.to}`] ??= []).push(r);
  const latest = Object.keys(reps).sort().pop();
  if (!latest) return null;
  const g = groupBy(reps[latest], r => r.campaign || r.adNo);
  return {
    period: latest,
    rows: Object.entries(g).sort((a, b) => b[1].cost - a[1].cost).map(([k, t]) => withRates(k, t)),
    total: withRates('合計', total(reps[latest])),
  };
}

export const airApplicantCount = (s: IngestStore, m: string) =>
  [...s.airApplicants.values()].filter(a => month(a.date) === m).length;

/** Indeed 日次のうち from〜to（両端を含む）の行。週次サマリー用 */
export function indeedRangeRows(s: IngestStore, from: string, to: string) {
  return [...s.indeedDaily.values()].filter(r => r.date >= from && r.date <= to);
}
/** 取り込んだ Indeed 日次の最終日（なければ空） */
export function indeedLastDate(s: IngestStore): string {
  return [...s.indeedDaily.keys()].sort().pop() ?? '';
}
