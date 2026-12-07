/**
 * 流入元別の決定・売上・粗利（docs/DESIGN.md 論点1・論点7、4章）。
 * 流入元は first_touch に紐付ける。紐付けできない候補者は「未設定」として件数を出す。
 */
import { monthList, type Row } from '../ingest/util.js';
import { hrMetrics, type HrOptions } from './hr.js';

export const CHANNELS = ['Indeed', 'Airワーク', 'ビズリーチ', 'オープンワーク', 'リファラル'] as const;
export type Channel = (typeof CHANNELS)[number] | 'その他' | '未設定';

/** 自由記入の流入元を5択（＋その他・未設定）に寄せる */
export function channelOf(v: unknown): Channel {
  const s = String(v ?? '').normalize('NFKC').toLowerCase().trim();
  if (!s) return '未設定';
  if (/indeed|インディード/.test(s)) return 'Indeed';
  if (/air|エアワーク|エアー/.test(s)) return 'Airワーク';
  if (/ビズ|biz/.test(s)) return 'ビズリーチ';
  if (/オープンワーク|openwork|^ow$/.test(s)) return 'オープンワーク';
  if (/リファラル|紹介|referral/.test(s)) return 'リファラル';
  return 'その他';
}

export function splitByChannel(cands: Row[], sel: Row[], ch: Channel) {
  const ids = new Set(cands.filter(c => channelOf(c['流入元']) === ch).map(c => c['候補者ID']));
  return { c: cands.filter(c => ids.has(c['候補者ID'])), s: sel.filter(s => ids.has(s['候補者ID'])) };
}

/** 実費方式：媒体・月のコスト（円） */
export type CostFn = (ch: Channel, month: string) => number | null | undefined;
/** 率方式：媒体・月の粗利率（0〜1）。null なら実費方式を使う */
export type RateFn = (ch: Channel, month: string) => number | null | undefined;

export interface ChannelCell {
  meet: number; rec1: number; itv: number; offers: number; joins: number;
  salesYen: number; cost: number; gross: number; grossRate: number | null;
}

/**
 * 粗利＝売上−コスト。コストは
 *  (a) 率方式：rateFn が値を返す媒体は 売上×(1−率)
 *  (b) 実費方式：それ以外は costFn の金額
 * 人件費は含まない（暫定。DESIGN.md 未決事項1）。
 * cur＝当月、cum＝from〜当月の累計。
 */
export function channelRows(
  cands: Row[], sel: Row[], m: string, from: string,
  opt: HrOptions, costFn: CostFn, rateFn?: RateFn,
): { ch: Channel; cur: ChannelCell; cum: ChannelCell }[] {
  const present = new Set(cands.map(c => channelOf(c['流入元'])));
  const chs: Channel[] = [...CHANNELS, ...(['その他', '未設定'] as const).filter(x => present.has(x))];
  const months = monthList(from, m);
  const fin = (o: Omit<ChannelCell, 'gross' | 'grossRate'>): ChannelCell => {
    const gross = o.salesYen - o.cost;
    return { ...o, gross, grossRate: o.salesYen > 0 ? gross / o.salesYen : null };
  };
  return chs.map(ch => {
    const sp = splitByChannel(cands, sel, ch);
    const one = (mm: string) => {
      const h = hrMetrics(sp.c, sp.s, mm, opt);
      const salesYen = h.sales * 10000;
      const rt = rateFn?.(ch, mm);
      const cost = rt != null ? salesYen * (1 - rt) : (costFn(ch, mm) || 0);
      return { meet: h.meet, rec1: h.rec1, itv: h.itv, offers: h.offers, joins: h.joins, salesYen, cost };
    };
    const cum = months.map(one).reduce((a, h) => ({
      meet: a.meet + h.meet, rec1: a.rec1 + h.rec1, itv: a.itv + h.itv, offers: a.offers + h.offers,
      joins: a.joins + h.joins, salesYen: a.salesYen + h.salesYen, cost: a.cost + h.cost,
    }), { meet: 0, rec1: 0, itv: 0, offers: 0, joins: 0, salesYen: 0, cost: 0 });
    return { ch, cur: fin(one(m)), cum: fin(cum) };
  });
}
