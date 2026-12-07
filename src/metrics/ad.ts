/** 求人広告の指標（定義は docs/DESIGN.md 4章と揃える） */
import type { AdTotals } from '../ingest/parsers.js';

export const div = (a: number, b: number): number | null => (b ? a / b : null);
export const zero = (): AdTotals => ({ imp: 0, clk: 0, st: 0, app: 0, cost: 0 });

export function add(t: AdTotals, r: Partial<AdTotals>): AdTotals {
  t.imp += r.imp || 0; t.clk += r.clk || 0; t.st += r.st || 0; t.app += r.app || 0; t.cost += r.cost || 0;
  return t;
}

export const total = (rows: Partial<AdTotals>[]): AdTotals => rows.reduce<AdTotals>((a, r) => add(a, r), zero());

/**
 * ctr＝クリック÷表示、asr＝応募開始÷クリック、ar＝応募÷クリック、
 * cpc＝費用÷クリック、cpa＝費用÷応募。分母0は null（画面では「—」）。
 */
export function rates(t: AdTotals) {
  return {
    ctr: div(t.clk, t.imp), asr: div(t.st, t.clk), ar: div(t.app, t.clk),
    cpc: div(t.cost, t.clk), cpa: div(t.cost, t.app),
  };
}

export function groupBy<T extends Partial<AdTotals>>(rows: T[], keyFn: (r: T) => string): Record<string, AdTotals> {
  const o: Record<string, AdTotals> = {};
  for (const r of rows) add(o[keyFn(r)] ??= zero(), r);
  return o;
}
