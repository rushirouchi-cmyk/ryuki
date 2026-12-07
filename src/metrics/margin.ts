/**
 * 粗利率の標準値と月別上書き、実費入力（docs/DESIGN.md 論点7、docs/SPEC.md 7章）。
 * 変更は追記専用の履歴として持ち、配列の後ろにある行ほど新しい（同じ媒体・月なら最後の行が効く）。
 * 画面は src/ui/ でこの関数を呼ぶだけにし、率の選び方をここ以外に書かない。
 */
import type { Channel, CostFn, RateFn } from './channel';

/** 率・実費を設定できる流入元。Indeed・Airワークは取り込んだ広告費を使う（DECISIONS.md D-21） */
export const RATE_CHANNELS = ['ビズリーチ', 'オープンワーク', 'リファラル'] as const;

/** 粗利率の変更。month=null は標準の率。rate=null の意味は month で変わる（rateFor 参照） */
export interface MarginRateEntry { channel: string; month: string | null; rate: number | null; changedBy: string; changedAt: string }
/** 実費の入力（円）。amount=null は入力の取り消し */
export interface CostInputEntry { channel: string; month: string; amount: number | null; changedBy: string; changedAt: string }

/** 媒体・月ごとに最後の行を残す */
function latest<T extends { channel: string; month: string | null }>(entries: T[]): Map<string, T> {
  const m = new Map<string, T>();
  for (const e of entries) m.set(e.channel + '\t' + (e.month ?? ''), e);
  return m;
}

export type RateBasis = 'month' | 'standard' | 'default';

/**
 * 媒体・月の粗利率。優先順は
 *  1. その月の上書き（rate=null の行は「上書きを外す」）
 *  2. 標準の率（rate=null の行は「率を使わない＝実費方式」）
 *  3. 既定値（標準の行が一度もないとき）
 * どれもなければ null（実費方式）。
 */
export function rateFor(
  ch: string, month: string, entries: MarginRateEntry[], defaults: Record<string, number> = {},
): { rate: number; basis: RateBasis } | null {
  const l = latest(entries);
  const mo = l.get(ch + '\t' + month);
  if (mo && mo.rate != null) return { rate: mo.rate, basis: 'month' };
  const std = l.get(ch + '\t');
  if (std) return std.rate != null ? { rate: std.rate, basis: 'standard' } : null;
  return defaults[ch] != null ? { rate: defaults[ch], basis: 'default' } : null;
}

/** 媒体・月の実費入力（円）。なければ null */
export function costInputFor(ch: string, month: string, inputs: CostInputEntry[]): number | null {
  return latest(inputs).get(ch + '\t' + month)?.amount ?? null;
}

/** channelRows に渡す率の関数。率を設定できない流入元は null（実費方式） */
export function makeRateFn(entries: MarginRateEntry[], defaults: Record<string, number> = {}): RateFn {
  return (ch: Channel, month: string) =>
    (RATE_CHANNELS as readonly string[]).includes(ch) ? rateFor(ch, month, entries, defaults)?.rate ?? null : null;
}

/**
 * channelRows に渡す実費の関数。率があればそちらが勝つ（channelRows 側）。
 * 率がない月は 実費入力 → 広告費（adCost）→ 0 の順。
 */
export function makeCostFn(inputs: CostInputEntry[], adCost: CostFn): CostFn {
  return (ch: Channel, month: string) => {
    if ((RATE_CHANNELS as readonly string[]).includes(ch)) return costInputFor(ch, month, inputs) ?? 0;
    return adCost(ch, month) ?? 0;
  };
}

/** 表に出す「コストの出し方」 */
export function costBasis(
  ch: string, month: string, entries: MarginRateEntry[], inputs: CostInputEntry[], defaults: Record<string, number> = {},
): string {
  if (ch === 'Indeed' || ch === 'Airワーク') return '広告費';
  if (!(RATE_CHANNELS as readonly string[]).includes(ch)) return 'なし';
  const r = rateFor(ch, month, entries, defaults);
  if (r) return r.basis === 'month' ? '率（月別）' : '率（標準）';
  return costInputFor(ch, month, inputs) != null ? '実費（入力）' : '実費（未入力）';
}
