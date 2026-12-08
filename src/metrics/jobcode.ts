/**
 * 職種コード（M7、docs/DESIGN.md 論点8）。コード表の解析・版・重点職種への対応・コードの一致率の定義はここだけに書く。
 * 候補者には3つの値がある：仮コード（後内さんがエントリー時）、AI推定（未実施）、確定コード（CA、主・副1・副2）。
 * AI推定は試験運用で、一致率を測るだけ（本番に昇格させる基準は未決事項7）。
 */
import { sha256 } from '../ingest/sha256';
import type { Row } from '../ingest/util';

/** 重点職種（集計用）。コード表の「重点職種（集計用）」列の値はこのどれか */
export const FOCUS_JOBS = ['施工管理', '生産技術', '設備保全', 'プラントエンジニア', 'サービスエンジニア', '営業', '不動産', '専門（重点外）', 'その他'] as const;

export interface CodeEntry { code: string; major: string; minor: string; focus: string; note: string }
export interface CodeTable { version: string; entries: CodeEntry[] }
export interface CodeTableProblem { row: number; code: string; message: string }

/** シートの職種コードタブ（A=コード, B=大区分, C=小区分, D=重点職種, E=備考。1行目は見出し） */
export function parseCodeTable(values: string[][]): { table: CodeTable; problems: CodeTableProblem[] } {
  const entries: CodeEntry[] = [];
  const problems: CodeTableProblem[] = [];
  const seen = new Set<string>();
  values.slice(1).forEach((r, i) => {
    const [code, major, minor, focus, note] = [0, 1, 2, 3, 4].map(k => String(r[k] ?? '').trim());
    if (!code) return;
    const row = i + 2;
    if (seen.has(code)) { problems.push({ row, code, message: '同じコードが2行あります（後の行は使いません）' }); return; }
    if (!(FOCUS_JOBS as readonly string[]).includes(focus)) problems.push({ row, code, message: focus ? '重点職種が9区分にありません' : '重点職種が空です' });
    seen.add(code);
    entries.push({ code, major, minor, focus, note });
  });
  return { table: { version: codeTableVersion(entries), entries }, problems };
}

/** 版：コード・大区分・小区分・重点職種の並びから作る短い識別子（備考だけの変更でも変わる） */
export function codeTableVersion(entries: CodeEntry[]): string {
  const canon = JSON.stringify(entries.map(e => [e.code, e.major, e.minor, e.focus, e.note]));
  return 'CT-' + sha256(canon).slice(0, 8);
}

export interface CodeTableDiff { added: CodeEntry[]; removed: CodeEntry[]; changed: { before: CodeEntry; after: CodeEntry }[] }
export function diffCodeTables(before: CodeTable, after: CodeTable): CodeTableDiff {
  const b = new Map(before.entries.map(e => [e.code, e]));
  const a = new Map(after.entries.map(e => [e.code, e]));
  return {
    added: after.entries.filter(e => !b.has(e.code)),
    removed: before.entries.filter(e => !a.has(e.code)),
    changed: after.entries.filter(e => b.has(e.code) && JSON.stringify(b.get(e.code)) !== JSON.stringify(e)).map(e => ({ before: b.get(e.code)!, after: e })),
  };
}

export const CODE_COLUMNS = { provisional: '仮コード（主）', confirmed: ['確定コード（主）', '確定コード（副1）', '確定コード（副2）'] } as const;
export const UNCONFIRMED = '未確定';
export const UNKNOWN_CODE = 'コード表にないコード';

const v = (c: Row, k: string) => String(c[k] ?? '').trim();

/** 候補者の重点職種：確定コード（主）をコード表で引く。空欄は「未確定」、表にないコードは「コード表にないコード」 */
export function focusJobOf(c: Row, table: CodeTable): string {
  const code = v(c, CODE_COLUMNS.confirmed[0]);
  if (!code) return UNCONFIRMED;
  return table.entries.find(e => e.code === code)?.focus || UNKNOWN_CODE;
}

/** コード表にないコードが入っているセル（候補者IDと列だけを返す） */
export function unknownCodes(cands: Row[], table: CodeTable): { ca: string; id: string; column: string; code: string }[] {
  const known = new Set(table.entries.map(e => e.code));
  const out: { ca: string; id: string; column: string; code: string }[] = [];
  for (const c of cands) for (const col of [CODE_COLUMNS.provisional, ...CODE_COLUMNS.confirmed]) {
    const code = v(c, col);
    if (code && !known.has(code)) out.push({ ca: String(c._ca ?? ''), id: v(c, '候補者ID'), column: col, code });
  }
  return out;
}

export interface Agreement {
  /** 推定（仮コードまたはAI推定）と確定コード（主）の両方がある候補者 */
  n: number;
  /** 推定＝確定コード（主） */
  main: number;
  /** 推定が確定コード（主・副1・副2）のどれか */
  any: number;
  /** 推定の重点職種＝確定コード（主）の重点職種 */
  focus: number;
}
export const rate = (k: number, n: number) => (n ? k / n : null);

/**
 * 推定コードと確定コードの一致（AI推定の精度測定と、比較の基準になる仮コードの一致）。
 * pred：候補者ID→推定コード。省略すると仮コード（主）を推定として使う。
 */
export function agreement(cands: Row[], table: CodeTable, pred?: Map<string, string>): Agreement {
  const focus = new Map(table.entries.map(e => [e.code, e.focus]));
  const o: Agreement = { n: 0, main: 0, any: 0, focus: 0 };
  for (const c of cands) {
    const p = pred ? (pred.get(v(c, '候補者ID')) ?? '') : v(c, CODE_COLUMNS.provisional);
    const conf = CODE_COLUMNS.confirmed.map(k => v(c, k));
    if (!p || !conf[0]) continue;
    o.n++;
    if (p === conf[0]) o.main++;
    if (conf.includes(p)) o.any++;
    const fp = focus.get(p), fc = focus.get(conf[0]);
    if (fp && fp === fc) o.focus++;
  }
  return o;
}

/** コードの入力状況（候補者の人数） */
export function codeCoverage(cands: Row[]) {
  return {
    candidates: cands.length,
    provisional: cands.filter(c => v(c, CODE_COLUMNS.provisional)).length,
    confirmed: cands.filter(c => v(c, CODE_COLUMNS.confirmed[0])).length,
  };
}
