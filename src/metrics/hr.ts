/**
 * 人材紹介の指標。定義の正本はこのファイル（docs/DESIGN.md 4章と揃える）。
 * 入力は管理シート由来の行（候補者・選考）。列名は docs/SHEET_SCHEMA.md。
 */
import { num, ymd, type Row } from '../ingest/util';
import { div } from './ad';

export type OfferDenom = 'interview' | 'rec';
export interface HrOptions {
  /** 標準手数料率（0〜1）。既定 0.35 */
  stdRate?: number;
  /** 内定率の分母：初回面接（既定）か推薦件数 */
  offerDenom?: OfferDenom;
}

/** 面談結果の選択肢（DESIGN.md 4章） */
export const MEETING_RESULTS = ['着座', '不着座', '日程変更', '辞退'] as const;

const hasDate = (v: unknown) => !!ymd(v);

/** 手数料率の列を 0〜1 に直す。'35' '35%' '0.35' を受け付ける。空欄は null */
export function feeRate(v: unknown): number | null {
  let rt = num(String(v ?? '').replace('%', ''));
  if (rt > 1) rt /= 100;
  return rt || null;
}

export interface HrMetrics {
  month: string;
  /** 面談人数＝初回面談日が当月の人数 */
  meet: number;
  rec1: number; rec3: number;
  /** 推薦率＝推薦日が1件以上ある候補者÷面談人数 */
  recRate: number | null;
  rec3Rate: number | null;
  /** 当月の推薦件数 */
  recCount: number;
  /** 書類通過（暫定）＝当月推薦のうち初回面接日があるもの */
  passed: number; passRate: number | null;
  itv: number; offers: number;
  offerRate: number | null; offerBase: number;
  accepted: number; acceptRate: number | null;
  joins: number;
  /** 売上（万円）＝入社日が当月の選考の 提示年収×手数料率（空欄は標準） */
  sales: number;
  /** 標準率で計算した件数 */
  stdUsed: number;
  /** シートに「面談日程確定日」「面談結果」列があるか */
  hasMeetCols: boolean;
  /** 着座率＝面談結果が「着座」の人数÷面談日程確定日が当月の人数 */
  meetRate: number | null;
}

export function hrMetrics(cands: Row[], sel: Row[], m: string, opt: HrOptions = {}): HrMetrics {
  const std = opt.stdRate ?? 0.35;
  const denom = opt.offerDenom ?? 'interview';
  const inM = (d: unknown) => ymd(d).slice(0, 7) === m;

  const meet = cands.filter(c => inM(c['初回面談日']));
  const recBy: Record<string, number> = {};
  for (const s of sel) if (hasDate(s['推薦日'])) recBy[s['候補者ID']] = (recBy[s['候補者ID']] ?? 0) + 1;
  const rec1 = meet.filter(c => (recBy[c['候補者ID']] ?? 0) >= 1).length;
  const rec3 = meet.filter(c => (recBy[c['候補者ID']] ?? 0) >= 3).length;

  const recs = sel.filter(s => inM(s['推薦日']));
  const passed = recs.filter(s => hasDate(s['初回面接日'])).length;
  const itv = sel.filter(s => inM(s['初回面接日']));
  const offers = sel.filter(s => inM(s['内定日']));
  const offerBase = denom === 'rec' ? recs.length : itv.length;
  const offerNum = (denom === 'rec' ? recs : itv).filter(s => hasDate(s['内定日'])).length;
  const accepted = offers.filter(s => hasDate(s['承諾日'])).length;

  const joins = sel.filter(s => inM(s['入社日']));
  let sales = 0, stdUsed = 0;
  for (const s of joins) {
    let rt = feeRate(s['手数料率(空欄は標準)']);
    if (rt == null) { rt = std; stdUsed++; }
    sales += num(s['提示年収(万円)']) * rt;
  }

  const hasMeetCols = cands.length > 0 && '面談日程確定日' in cands[0] && '面談結果' in cands[0];
  let meetRate: number | null = null;
  if (hasMeetCols) {
    const sched = cands.filter(c => inM(c['面談日程確定日']));
    // 完全一致で数える（部分一致だと「不着座」も数えてしまう）
    meetRate = div(sched.filter(c => String(c['面談結果']).trim() === '着座').length, sched.length);
  }

  return {
    month: m, meet: meet.length, rec1, rec3,
    recRate: div(rec1, meet.length), rec3Rate: div(rec3, meet.length),
    recCount: recs.length, passed, passRate: div(passed, recs.length),
    itv: itv.length, offers: offers.length, offerRate: div(offerNum, offerBase), offerBase,
    accepted, acceptRate: div(accepted, offers.length),
    joins: joins.length, sales, stdUsed, hasMeetCols, meetRate,
  };
}

export const OWNER_OTHER = '担当未設定・他';

/** CAごとの指標。owners にいない担当者の候補者は「担当未設定・他」にまとめる */
export function byOwner(cands: Row[], sel: Row[], m: string, opt: HrOptions = {}, owners?: string[]) {
  const list = owners ?? [...new Set(cands.map(c => c['担当者']).filter(Boolean))];
  const pick = (cs: Row[]) => {
    const ids = new Set(cs.map(c => c['候補者ID']));
    return hrMetrics(cs, sel.filter(s => ids.has(s['候補者ID'])), m, opt);
  };
  const rows = list.map(o => ({ owner: o, ...pick(cands.filter(c => c['担当者'] === o)) }));
  const other = cands.filter(c => !list.includes(c['担当者']));
  if (other.length) rows.push({ owner: OWNER_OTHER, ...pick(other) });
  return rows;
}

export interface HrRangeCounts { meet: number; recCount: number; itv: number; offers: number; accepted: number; joins: number; sales: number }

/**
 * 期間（from〜to、両端を含む 'YYYY-MM-DD'）の件数。週次サマリー用。数え方は hrMetrics と同じで、月の代わりに期間で区切る。
 * 面談＝初回面談日、推薦＝推薦日、初回面接＝初回面接日、内定＝内定日、承諾＝承諾日、入社＝入社日が期間内。売上は入社の 提示年収×手数料率（空欄は標準）。
 */
export function hrRangeCounts(cands: Row[], sel: Row[], from: string, to: string, opt: HrOptions = {}): HrRangeCounts {
  const std = opt.stdRate ?? 0.35;
  const inR = (d: unknown) => { const x = ymd(d); return !!x && x >= from && x <= to; };
  const joins = sel.filter(s => inR(s['入社日']));
  return {
    meet: cands.filter(c => inR(c['初回面談日'])).length,
    recCount: sel.filter(s => inR(s['推薦日'])).length,
    itv: sel.filter(s => inR(s['初回面接日'])).length,
    offers: sel.filter(s => inR(s['内定日'])).length,
    accepted: sel.filter(s => inR(s['承諾日'])).length,
    joins: joins.length,
    sales: joins.reduce((a, s) => a + num(s['提示年収(万円)']) * (feeRate(s['手数料率(空欄は標準)']) ?? std), 0),
  };
}
