/** CSVの行 → レコード（旧版 prototype/core.js から移植） */
import { hash, norm, num, ymd, type Period, type Row } from './util.js';
import type { Dist, Media } from './detect.js';

/** 広告の数値（表示・クリック・応募開始・応募・費用） */
export interface AdTotals { imp: number; clk: number; st: number; app: number; cost: number }

export interface AdDaily extends AdTotals { media: 'indeed'; date: string }
export interface AdJob extends AdTotals {
  id: string; media: Media; from: string; to: string;
  client: string; title: string; tkey: string;
  locs: number; prefs: Record<string, number>;
}
export interface AirAd extends AdTotals {
  id: string; media: 'air'; date: string; from: string; to: string;
  adNo: string; campaign: string; dist: Dist; jobs: number;
}
export interface IndeedApplicant {
  id: string; media: 'indeed'; pkey: string; name: string; date: string;
  status: string; title: string; tkey: string; place: string; pref: string;
  route: string; resPref: string;
}
export interface AirApplicant {
  id: string; media: 'air'; date: string; status: string; jobId: string;
  client: string; title: string; tkey: string; via: string;
}

const compact = (d: string) => d.replace(/-/g, '');

export function indeedDaily(rows: Row[]): AdDaily[] {
  const out: Record<string, AdDaily> = {};
  for (const r of rows) {
    const d = ymd(r['日付']);
    if (!d) continue;
    const o = out[d] ?? (out[d] = { media: 'indeed', date: d, imp: 0, clk: 0, st: 0, app: 0, cost: 0 });
    o.imp += num(r['表示回数']); o.clk += num(r['クリック数']); o.st += num(r['応募開始数']);
    o.app += num(r['応募数']); o.cost += num(r['費用']);
  }
  return Object.values(out);
}

interface JobFields {
  client: (r: Row) => string | undefined; title: (r: Row) => string | undefined;
  imp: string; clk: string; st: string; app: string; cost: string;
}

function aggJobs(rows: Row[], media: Media, period: Period, f: JobFields): AdJob[] {
  const out: Record<string, AdJob> = {};
  for (const r of rows) {
    const client = (f.client(r) ?? '').trim();
    const title = (f.title(r) ?? '').replace(/\\/g, '').trim();
    if (!title) continue;
    const key = norm(client + '|' + title);
    const o = out[key] ?? (out[key] = {
      id: '', media, from: period.from, to: period.to, client, title, tkey: norm(title),
      imp: 0, clk: 0, st: 0, app: 0, cost: 0, locs: 0, prefs: {},
    });
    o.imp += num(r[f.imp]); o.clk += num(r[f.clk]); o.st += num(r[f.st]);
    o.app += num(r[f.app]); o.cost += num(r[f.cost]); o.locs++;
    const p = r['都道府県'];
    if (p) o.prefs[p] = (o.prefs[p] ?? 0) + 1;
  }
  return Object.values(out).map(o => {
    o.id = `${media}-${compact(o.from)}-${compact(o.to)}-${hash(norm(o.client + '|' + o.title))}`;
    return o;
  });
}

export const indeedJobs = (rows: Row[], period: Period) => aggJobs(rows, 'indeed', period, {
  client: r => r['企業名'], title: r => r['求人'],
  imp: '表示回数', clk: 'クリック数', st: '応募開始数', app: '応募数', cost: '費用',
});

export const airJobs = (rows: Row[], period: Period) => aggJobs(rows, 'air', period, {
  client: r => r['企業名'], title: r => r['求人タイトル'],
  imp: '表示回数', clk: 'クリック数', st: '応募開始数', app: '応募数', cost: '利用金額',
});

/** Airワーク広告。期間集計なので月次合計には入れない（DESIGN.md 4章） */
export function airAds(rows: Row[], dist: Dist, period: Period | null): AirAd[] {
  const out: AirAd[] = [];
  for (const r of rows) {
    const d = period ? period.from : ymd(r['抽出期間(抽出日）'] ?? r['抽出期間(抽出日)']);
    if (!d) continue;
    const to = period ? period.to : d;
    const no = String(r['広告番号'] ?? '');
    out.push({
      id: `air-${compact(d)}-${compact(to)}-${no}-${dist}`, media: 'air', date: d, from: d, to,
      adNo: no, campaign: r['キャンペーン名'] ?? '', dist,
      imp: num(r['表示回数']), clk: num(r['クリック数']), st: num(r['応募開始数']),
      app: num(r['応募数']), cost: num(r['費用']), jobs: num(r['配信実績あり求人数']),
    });
  }
  return out;
}

/**
 * Indeed応募者。保存するのは氏名とキーのハッシュだけ（DESIGN.md 論点4）。
 * キー＝メールのローカル部から `_suffix` を除いたもののハッシュ。
 * メールがなければ電話番号、それもなければ氏名のハッシュで代用する。
 * 旧版にあった personKey（電話番号由来）は使われていないので持たない。
 */
export function indeedApplicants(rows: Row[]): IndeedApplicant[] {
  const out: IndeedApplicant[] = [];
  for (const r of rows) {
    const d = ymd(r['日付']);
    if (!d) continue;
    const local = String(r['メールアドレス'] ?? '').split('@')[0].replace(/_[^_]*$/, '');
    const ph = String(r['電話番号'] ?? '').replace(/\D/g, '');
    const pkey = hash(local || ph || r['名前']);
    const place = r['勤務地'] ?? '';
    out.push({
      id: `indeed-${pkey}-${compact(d)}-${hash(norm(r['職種名']))}`, media: 'indeed', pkey,
      name: String(r['名前'] ?? '').trim(), date: d, status: r['ステータス'] ?? '',
      title: r['職種名'] ?? '', tkey: norm(r['職種名']), place,
      pref: (place.match(/^(.{2,3}[都道府県])/) ?? [])[1] ?? '',
      route: r['応募経路'] ?? '', resPref: r['応募者の居住地'] ?? '',
    });
  }
  return out;
}

/** Airワーク応募者。氏名・連絡先は保存しない */
export function airApplicants(rows: Row[]): AirApplicant[] {
  return rows
    .map(r => ({
      id: 'air-' + r['応募ID'], media: 'air' as const, date: ymd(r['応募日時']),
      status: r['対応状況'] ?? '', jobId: String(r['応募求人ID'] ?? ''),
      client: r['応募勤務地'] ?? '', title: r['職種名'] ?? '', tkey: norm(r['職種名']),
      via: r['応募媒体'] ?? '',
    }))
    .filter(a => a.date);
}

/** 求人タイトル×都道府県で応募者を求人に紐付ける */
export function matchApplicants<A extends { tkey: string; pref?: string }>(apps: A[], jobs: AdJob[]) {
  const idx: Record<string, AdJob[]> = {};
  for (const j of jobs) (idx[j.tkey] ??= []).push(j);
  let hit = 0;
  const res = apps.map(a => {
    const c = idx[a.tkey];
    if (!c) return { a, job: null as AdJob | null };
    hit++;
    let best = c[0];
    if (a.pref) {
      const m = c.find(j => j.prefs[a.pref!]);
      if (m) best = m;
    }
    return { a, job: best };
  });
  return { res, hit, total: apps.length };
}
