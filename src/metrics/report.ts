/**
 * 外部提出（金融機関・取引先）の集計と、少数セルの扱い（docs/DESIGN.md 論点9）。
 * 提出した数字は src/report/ のスナップショットに固定し、ここの定義を直しても過去の提出値は動かさない。
 * 定義を変えたら DEFINITION_VERSION を上げる（スナップショットに埋め込む）。
 */
import { monthList, ymd, type Row } from '../ingest/util';
import { channelOf, CHANNELS } from './channel';
import { hrMetrics, type HrOptions } from './hr';
import { focusJobOf, UNCONFIRMED, type CodeTable } from './jobcode';

export const DEFINITION_VERSION = 'v2（2026-12-08）';

export type Dimension = 'channel' | 'job' | 'placement';
export const DIMENSION_LABEL: Record<Dimension, string> = { channel: '流入元別', job: '職種別', placement: '決定先求人別' };

export type ColKey = 'meet' | 'recCount' | 'itv' | 'offers' | 'joins' | 'sales';
export const COL_LABEL: Record<ColKey, string> = {
  meet: '面談', recCount: '推薦', itv: '初回面接', offers: '内定', joins: '入社', sales: '売上（万円）',
};
/** 切り口ごとの列。決定先求人は選考単位なので面談・推薦・面接は出さない */
export const COLUMNS: Record<Dimension, ColKey[]> = {
  channel: ['meet', 'recCount', 'itv', 'offers', 'joins', 'sales'],
  job: ['meet', 'recCount', 'itv', 'offers', 'joins', 'sales'],
  placement: ['offers', 'joins', 'sales'],
};

/** 各列の定義（提出物の「定義」シートにそのまま載せる） */
export const DEFINITIONS: string[] = [
  '面談：初回面談日が期間内の候補者の人数',
  '推薦：推薦日が期間内の選考の件数',
  '初回面接：初回面接日が期間内の選考の件数',
  '内定：内定日が期間内の選考の件数',
  '入社：入社日が期間内の選考の件数',
  '売上（万円）：入社日が期間内の選考の 提示年収×手数料率（手数料率が空欄の選考は標準手数料率）。返戻金は差し引いていない',
  '流入元別：候補者の流入元（最初の接点）。空欄は「未設定」',
  '職種別：候補者の確定コード（主）を職種コード表で重点職種に置き換えたもの（コード表の版は提出物に記載）。確定コードが空欄は「未確定」、表にないコードは「コード表にないコード」',
  '決定先求人別：内定または入社が期間内にある選考の求人。企業名を出さない設定では求人名だけ',
  '期間：月、または四半期（暦の3か月）。日付は日本時間',
  '少数の扱い：1〜4の件数は「1〜4」と表示する。入社が1〜4の行の売上は表示しない。列の中で伏せたセルが1つだけのときは、合計から逆算できないよう次に小さい値も伏せる（補助秘匿）。合計行も同じ規則',
  '候補者の氏名・連絡先・現職は含まない',
];

export type Period = { kind: 'month' | 'quarter'; key: string };

/** 期間の月の一覧。四半期の key は 'YYYY-Qn' */
export function periodMonths(p: Period): string[] {
  if (p.kind === 'month') return [p.key];
  const [y, q] = p.key.split('-Q').map(Number);
  const m1 = (q - 1) * 3 + 1;
  return monthList(`${y}-${String(m1).padStart(2, '0')}`, `${y}-${String(m1 + 2).padStart(2, '0')}`);
}
export function periodLabel(p: Period): string {
  const ms = periodMonths(p);
  const [y, a] = ms[0].split('-');
  if (p.kind === 'month') return `${y}年${Number(a)}月`;
  return `${y}年${Number(a)}〜${Number(ms[2].split('-')[1])}月`;
}
export function quarterOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${y}-Q${Math.ceil(m / 3)}`;
}

export type Counts = Record<ColKey, number>;
export interface ReportRow { key: string; counts: Counts }

const zero = (): Counts => ({ meet: 0, recCount: 0, itv: 0, offers: 0, joins: 0, sales: 0 });
const add = (a: Counts, b: Counts): Counts => {
  const o = zero();
  for (const k of Object.keys(o) as ColKey[]) o[k] = a[k] + b[k];
  return o;
};

function sum(cands: Row[], sel: Row[], months: string[], opt: HrOptions): Counts {
  return months.map(m => {
    const h = hrMetrics(cands, sel, m, opt);
    return { meet: h.meet, recCount: h.recCount, itv: h.itv, offers: h.offers, joins: h.joins, sales: h.sales };
  }).reduce(add, zero());
}

/** コード表がないとき（読めなかったとき）は、シートの「重点職種（確定）」列（同じ表を引く数式）を使う */
const jobOfFn = (t?: CodeTable) => (t ? (c: Row) => focusJobOf(c, t) : (c: Row) => String(c['重点職種（確定）'] ?? '').trim() || UNCONFIRMED);

/** 切り口ごとの集計（伏せる前の値） */
export function reportRows(
  cands: Row[], sel: Row[], p: Period, dim: Dimension, opt: HrOptions, o: { showCompany?: boolean; codeTable?: CodeTable } = {},
): ReportRow[] {
  const months = periodMonths(p);
  if (dim === 'placement') {
    const inP = (d: unknown) => months.includes(ymd(d).slice(0, 7));
    const keyOf = (s: Row) => {
      const job = String(s['求人名'] ?? '').trim() || '（求人名なし）';
      return o.showCompany ? `${String(s['企業名'] ?? '').trim() || '（企業名なし）'}：${job}` : job;
    };
    const groups = new Map<string, Row[]>();
    for (const s of sel) {
      if (!inP(s['内定日']) && !inP(s['入社日'])) continue;
      const k = keyOf(s);
      groups.set(k, [...(groups.get(k) ?? []), s]);
    }
    return [...groups].map(([key, ss]) => ({ key, counts: sum(cands, ss, months, opt) }))
      .sort((a, b) => b.counts.joins - a.counts.joins || b.counts.offers - a.counts.offers || a.key.localeCompare(b.key, 'ja'));
  }
  const keyOf = dim === 'channel' ? (c: Row) => channelOf(c['流入元']) : jobOfFn(o.codeTable);
  const keys: string[] = dim === 'channel' ? [...CHANNELS] : [];
  for (const c of cands) { const k = keyOf(c); if (!keys.includes(k)) keys.push(k); }
  if (dim === 'job') { const last = (k: string) => (k === UNCONFIRMED ? 2 : k === 'コード表にないコード' ? 1 : 0); keys.sort((a, b) => last(a) - last(b) || a.localeCompare(b, 'ja')); }
  return keys.map(key => {
    const cs = cands.filter(c => keyOf(c) === key);
    const ids = new Set(cs.map(c => c['候補者ID']));
    return { key, counts: sum(cs, sel.filter(s => ids.has(s['候補者ID'])), months, opt) };
  });
}

export const SMALL_MIN = 1, SMALL_MAX = 4;
export type Shown = number | '1〜4' | '非表示';
export interface MaskedRow { key: string; cells: Partial<Record<ColKey, Shown>> }

const small = (n: number) => n >= SMALL_MIN && n <= SMALL_MAX;

/** 少数セルを伏せる（DEFINITIONS の「少数の扱い」）。合計行を最後に付ける */
export function maskRows(rows: ReportRow[], cols: ColKey[]): { rows: MaskedRow[]; total: MaskedRow } {
  const all = [...rows, { key: '合計', counts: rows.reduce((a, r) => add(a, r.counts), zero()) }];
  const hidden = all.map(() => new Set<ColKey>());
  all.forEach((r, i) => {
    for (const k of cols) {
      if (k === 'sales') { if (small(r.counts.joins)) hidden[i].add(k); }
      else if (small(r.counts[k])) hidden[i].add(k);
    }
  });
  // 補助秘匿：本体の行（合計以外）で伏せたセルが1つだけの列は、次に小さい正の値も伏せる
  const body = all.length - 1;
  for (const k of cols) {
    const masked = [...Array(body).keys()].filter(i => hidden[i].has(k));
    if (masked.length !== 1) continue;
    const cand = [...Array(body).keys()].filter(i => !hidden[i].has(k) && all[i].counts[k] > 0)
      .sort((a, b) => all[a].counts[k] - all[b].counts[k]);
    if (cand.length) hidden[cand[0]].add(k);
    else hidden[body].add(k); // ほかに伏せられる値がなければ合計を伏せる
  }
  const out = all.map((r, i) => ({
    key: r.key,
    cells: Object.fromEntries(cols.map(k => [k, hidden[i].has(k)
      ? (k === 'sales' || !small(r.counts[k]) ? '非表示' : '1〜4')
      : k === 'sales' ? Math.round(r.counts[k] * 10) / 10 : r.counts[k]])) as MaskedRow['cells'],
  }));
  return { rows: out.slice(0, -1), total: out[out.length - 1] };
}
