/** 取り込みで共通に使う小さな関数（旧版 prototype/core.js から移植） */
import Papa from 'papaparse';

export type Row = Record<string, string>;
export interface Period { from: string; to: string }

/** 数値化。カンマ・円記号・空白を除く。数値にならなければ 0 */
export function num(v: unknown): number {
  if (v == null) return 0;
  const n = parseFloat(String(v).replace(/[,，円¥\s]/g, ''));
  return isFinite(n) ? n : 0;
}

/** 照合用の正規化（NFKC、バックスラッシュ・空白除去、縦棒の統一） */
export function norm(s: unknown): string {
  return String(s == null ? '' : s)
    .normalize('NFKC')
    .replace(/\\/g, '')
    .replace(/[|｜]/g, '｜')
    .replace(/\s+/g, '');
}

/** FNV-1a 32bit（base36）。旧版とIDを一致させるために同じ方式を使う */
export function hash(s: unknown): string {
  let h = 0x811c9dc5;
  const t = String(s);
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** 日付文字列 → 'YYYY-MM-DD'。読めなければ '' */
export function ymd(s: unknown): string {
  if (!s) return '';
  const m = String(s).match(/(\d{4})[/\-年.](\d{1,2})[/\-月.](\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

/** 週の起点（月曜始まり） */
export function weekStart(d: string): string {
  const t = new Date(d + 'T00:00:00Z');
  const w = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - w);
  return t.toISOString().slice(0, 10);
}

export const month = (d: string): string => (d ? d.slice(0, 7) : '');

/** ファイル名の 'YYYYMMDD_YYYYMMDD' から期間を読む */
export function rangeFromName(name: string): Period | null {
  const m = String(name).match(/(\d{8})[_-](\d{8})/);
  if (!m) return null;
  const f = (x: string) => `${x.slice(0, 4)}-${x.slice(4, 6)}-${x.slice(6)}`;
  return { from: f(m[1]), to: f(m[2]) };
}

export const stripBom = (t: string): string => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

export function parseCSV(text: string): Row[] {
  return Papa.parse<Row>(stripBom(text), { header: true, skipEmptyLines: true }).data;
}

export function monthList(from: string, to: string): string[] {
  const o: string[] = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    o.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return o;
}
