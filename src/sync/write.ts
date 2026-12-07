/**
 * 顧客管理画面からCA別シートへ書き戻す（docs/SPEC.md 9章、DECISIONS.md D-33〜D-36）。
 * - 書く列は許可リスト（CANDIDATE_WRITABLE / SELECTION_WRITABLE）だけ。数式・現職会社名の列には書かない。
 * - 書く直前に行を読み直し、候補者ID（選考は＋企業名・求人名）で行を特定する。行番号は信じない。
 * - 変える欄の今の値が、画面を開いたときの値と違えば書かない（他で変更された＝衝突）。
 * - 権限は書き込む人の Google の権限に従う（他のCAのファイルには書けない）。
 * - エラーメッセージに入力値（氏名・自由記入を含む）は入れない。列名と候補者IDだけ。
 */
import { CHANNELS } from '../metrics/channel';
import { MEETING_RESULTS } from '../metrics/hr';
import { ymd } from '../ingest/util';
import { joinColumns } from './read';
import {
  CANDIDATE_WRITABLE, LAST_FORMULA_ROW, NEW_CANDIDATE_COLUMNS, NEW_SELECTION_COLUMNS, PRIVATE_RANGES, SELECTION_WRITABLE,
  type SheetReader, type SheetSource, type SheetWriter,
} from './sources';
import { ACTIVITY, CAND_DATES, REQUIRED_BY_STAGE, SEL_DATES, selectionKey, STAGES } from './validate';

/** 辞退・不採用の理由（シートの設定 K9:K16 と同じ） */
export const REASONS = ['年収条件', '勤務地・転勤', '他社内定', '現職残留', '経験・スキル不足', '面接評価', '志向の不一致', 'その他'] as const;
/** 自由記入の列（集計しない） */
export const FREE_TEXT = ['次回アクション', 'メモ', '次の一手'] as const;
const NUMERIC = ['面接回数', '提示年収(万円)'];
const OPTIONS: Record<string, readonly string[]> = {
  '活動状況': ACTIVITY, '面談結果': MEETING_RESULTS, '流入元': CHANNELS, 'ステージ': STAGES, '辞退・不採用の理由': REASONS,
};
const DATES = new Set([...CAND_DATES, ...SEL_DATES]);
const TEXT_MAX = 1000;
const NAME_MAX = 50;

export class WriteError extends Error {}

export type Fields = Record<string, string>;
export interface Check { errors: Record<string, string>; warnings: string[] }

/** 入力の確認。errors があれば書かない。warnings は書くが知らせる（ステージに必要な日付が空など） */
export function checkFields(kind: 'candidate' | 'selection', f: Fields): Check {
  const errors: Record<string, string> = {};
  const allow = kind === 'candidate' ? CANDIDATE_WRITABLE : SELECTION_WRITABLE;
  for (const [k, raw] of Object.entries(f)) {
    const v = (raw ?? '').trim();
    if (!(k in allow) && !(kind === 'selection' && (k === '企業名' || k === '求人名'))) { errors[k] = 'この列は書き込めません'; continue; }
    if (!v) continue;
    if (OPTIONS[k] && !OPTIONS[k].includes(v)) errors[k] = '選択肢にない値です';
    else if (DATES.has(k) && !ymd(v)) errors[k] = '日付として読めません';
    else if (NUMERIC.includes(k) && !/^\d+(\.\d+)?$/.test(v.normalize('NFKC'))) errors[k] = '数字で入力してください';
    else if (k === '手数料率(空欄は標準)' && !/^\d+(\.\d+)?%?$/.test(v.normalize('NFKC'))) errors[k] = '35% または 0.35 の形で入力してください';
    else if (k === '氏名' && v.length > NAME_MAX) errors[k] = `${NAME_MAX}文字以内にしてください`;
    else if (v.length > TEXT_MAX) errors[k] = `${TEXT_MAX}文字以内にしてください`;
  }
  const warnings: string[] = [];
  if (kind === 'selection' && f['ステージ']) {
    for (const c of REQUIRED_BY_STAGE[f['ステージ']] ?? []) if (!(f[c] ?? '').trim()) warnings.push(`ステージ「${f['ステージ']}」なら${c}が必要です`);
  }
  if (kind === 'candidate' && '氏名' in f && !(f['氏名'] ?? '').trim()) errors['氏名'] = '氏名は空にできません';
  if (kind === 'candidate' && '流入元' in f && !f['流入元']) warnings.push('流入元が空です（集計では「未設定」になります）');
  if (kind === 'candidate' && f['面談結果'] && !f['面談日程確定日']) warnings.push('面談結果があるのに面談日程確定日が空です');
  if (kind === 'candidate' && f['活動状況'] === '活動中' && !f['次回接点日']) warnings.push('活動中なら次回接点日を入れてください');
  return { errors, warnings };
}

/** 比べるための正規化（日付は YYYY-MM-DD、他は前後の空白を除く） */
export function normCell(col: string, v: unknown): string {
  const s = String(v ?? '').trim();
  return DATES.has(col) ? ymd(s) || s : s;
}

/** シートに書く文字列。日付は YYYY/MM/DD。文字は数式として解釈されないよう先頭が = + - @ なら ' を付ける */
export function toSheetValue(col: string, v: string): string {
  const s = (v ?? '').trim();
  if (!s) return '';
  if (DATES.has(col)) return ymd(s).replace(/-/g, '/');
  if (NUMERIC.includes(col)) return s.normalize('NFKC');
  if (col === '手数料率(空欄は標準)') return s.normalize('NFKC');
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

/** 変わった列 */
export function changedColumns(base: Fields, next: Fields): string[] {
  return Object.keys(next).filter(k => normCell(k, next[k]) !== normCell(k, base[k]));
}

const col1 = (v: string[][]) => v.map(r => String(r?.[0] ?? '').trim());

/** 候補者の行番号（シート上、2〜）。見つからない・複数なら WriteError */
async function findCandidateRow(read: SheetReader, src: SheetSource, id: string): Promise<number> {
  const a = col1(await read(src.spreadsheetId, '候補者!A1:A'));
  const rows = a.map((v, i) => (i > 0 && v === id ? i + 1 : 0)).filter(Boolean);
  if (rows.length !== 1) throw new WriteError(rows.length ? `候補者ID ${id} がシートに2行以上あります` : `候補者ID ${id} がシートに見つかりません。読み込み直してください`);
  return rows[0];
}

async function findSelectionRow(read: SheetReader, src: SheetSource, key: string): Promise<number> {
  const [a, de] = await Promise.all([read(src.spreadsheetId, '選考!A1:A'), read(src.spreadsheetId, '選考!D1:E')]);
  const t = joinColumns([a, de]);
  const rows = t.map((r, i) => (i > 0 && selectionKey({ '候補者ID': String(r[0] ?? '').trim(), '企業名': String(r[1] ?? '').trim(), '求人名': String(r[2] ?? '').trim() }) === key ? i + 1 : 0)).filter(Boolean);
  if (rows.length !== 1) throw new WriteError(rows.length ? 'この選考（候補者ID＋企業名＋求人名）がシートに2行以上あります' : 'この選考がシートに見つかりません。企業名・求人名が変わっていないか確認し、読み込み直してください');
  return rows[0];
}

export interface EditResult { row: number; written: string[] }

/**
 * 1人の候補者、または1件の選考の変更を書く。
 * base＝画面を開いたときの値、next＝入力後の値（どちらも書き込める列だけ）。
 */
export async function applyEdit(
  read: SheetReader, write: SheetWriter, src: SheetSource,
  target: { kind: 'candidate'; id: string } | { kind: 'selection'; key: string },
  base: Fields, next: Fields,
): Promise<EditResult> {
  const kind = target.kind;
  const { errors } = checkFields(kind, next);
  if (Object.keys(errors).length) throw new WriteError(`入力を直してください（${Object.keys(errors).join('・')}）`);
  const cols = changedColumns(base, next);
  if (!cols.length) return { row: 0, written: [] };
  const allow = kind === 'candidate' ? CANDIDATE_WRITABLE : SELECTION_WRITABLE;
  const tab = kind === 'candidate' ? '候補者' : '選考';
  const row = target.kind === 'candidate' ? await findCandidateRow(read, src, target.id) : await findSelectionRow(read, src, target.key);
  // 衝突の確認：変える欄の今の値が開いたときと同じか
  const now = await Promise.all(cols.map(c => read(src.spreadsheetId, `${tab}!${allow[c]}${row}`)));
  const conflict = cols.filter((c, i) => normCell(c, now[i]?.[0]?.[0]) !== normCell(c, base[c]));
  if (conflict.length) throw new WriteError(`他の場所で変更されています（${conflict.join('・')}）。読み込み直してから入力してください`);
  for (const c of cols) await write(src.spreadsheetId, `${tab}!${allow[c]}${row}`, [[toSheetValue(c, next[c])]]);
  return { row, written: cols };
}

/** 選考を1件足す。候補者IDの列（A）が空いている最初の行に書く（B・C は数式で埋まるため append は使わない） */
export async function addSelection(
  read: SheetReader, write: SheetWriter, src: SheetSource, id: string, f: Record<(typeof NEW_SELECTION_COLUMNS)[number], string>,
): Promise<EditResult> {
  if (!f['企業名'].trim()) throw new WriteError('企業名を入れてください');
  const { errors } = checkFields('selection', f);
  if (Object.keys(errors).length) throw new WriteError(`入力を直してください（${Object.keys(errors).join('・')}）`);
  await findCandidateRow(read, src, id);
  const [a, de] = await Promise.all([read(src.spreadsheetId, '選考!A1:A'), read(src.spreadsheetId, '選考!D1:E')]);
  const t = joinColumns([a, de]);
  const key = selectionKey({ '候補者ID': id, '企業名': f['企業名'].trim(), '求人名': f['求人名'].trim() });
  if (t.some((r, i) => i > 0 && selectionKey({ '候補者ID': String(r[0] ?? '').trim(), '企業名': String(r[1] ?? '').trim(), '求人名': String(r[2] ?? '').trim() }) === key))
    throw new WriteError('同じ候補者・企業名・求人名の選考がすでにあります');
  let row = t.findIndex((r, i) => i > 0 && !String(r[0] ?? '').trim() && !String(r[1] ?? '').trim() && !String(r[2] ?? '').trim()) + 1;
  if (row <= 0) row = Math.max(2, t.length + 1);
  if (row > LAST_FORMULA_ROW) throw new WriteError('選考シートの数式が入っている行（500行目まで）を使い切っています。使い方シートの手順で行を足してください');
  await write(src.spreadsheetId, `選考!D${row}:G${row}`, [NEW_SELECTION_COLUMNS.map(c => toSheetValue(c, f[c]))]);
  await write(src.spreadsheetId, `選考!A${row}`, [[id]]);
  return { row, written: ['候補者ID', ...NEW_SELECTION_COLUMNS] };
}

/**
 * 候補者を1人足す。候補者IDだけが振ってある空き行があればそこを使い、なければIDの列が空の最初の行に次のIDを振る。
 * 同じ氏名の候補者がいれば、sameNameOk が true のときだけ書く（同じ人を二重に登録しないため）。
 */
export async function addCandidate(
  read: SheetReader, write: SheetWriter, src: SheetSource,
  f: Record<(typeof NEW_CANDIDATE_COLUMNS)[number], string>, o: { sameNameOk?: boolean } = {},
): Promise<EditResult & { id: string; sameName?: string[] }> {
  const { errors } = checkFields('candidate', f);
  if (Object.keys(errors).length) throw new WriteError(`入力を直してください（${Object.keys(errors).join('・')}）`);
  const [ab, ce, kl] = await Promise.all(['候補者!A1:B', '候補者!C1:E', '候補者!K1:L'].map(r => read(src.spreadsheetId, r)));
  const t = joinColumns([ab, ce, kl]).map(r => r.map(v => String(v ?? '').trim()));
  const name = f['氏名'].trim().normalize('NFKC').replace(/\s+/g, '');
  const same = t.filter((r, i) => i > 0 && r[0] && r[1].normalize('NFKC').replace(/\s+/g, '') === name).map(r => r[0]);
  if (same.length && !o.sameNameOk) return { row: 0, written: [], id: '', sameName: same };
  // ID だけの空き行（氏名〜次回接点日がすべて空）
  let row = t.findIndex((r, i) => i > 0 && r[0] && r.slice(1).every(v => !v)) + 1;
  let id = row > 0 ? t[row - 1][0] : '';
  let newId = false;
  if (row <= 0) {
    row = t.findIndex((r, i) => i > 0 && r.every(v => !v)) + 1;
    if (row <= 0) row = Math.max(2, t.length + 1);
    const nums = t.slice(1).map(r => Number(r[0])).filter(n => Number.isInteger(n) && n >= src.idFrom && n < src.idFrom + 1000);
    id = String(nums.length ? Math.max(...nums) + 1 : src.idFrom);
    newId = true;
  }
  if (row > LAST_FORMULA_ROW) throw new WriteError('候補者シートの数式が入っている行（500行目まで）を使い切っています。使い方シートの手順で行を足してください');
  await write(src.spreadsheetId, `候補者!B${row}:E${row}`, [[toSheetValue('氏名', f['氏名']), src.ca, toSheetValue('流入元', f['流入元']), toSheetValue('初回面談日', f['初回面談日'])]]);
  await write(src.spreadsheetId, `候補者!K${row}:L${row}`, [[toSheetValue('活動状況', f['活動状況']), toSheetValue('次回接点日', f['次回接点日'])]]);
  if (newId) await write(src.spreadsheetId, `候補者!A${row}`, [[id]]);
  return { row, written: [...(newId ? ['候補者ID'] : []), '担当者', ...NEW_CANDIDATE_COLUMNS], id };
}

/**
 * 氏名と自由記入の列を読む（顧客管理画面の表示用）。戻り値は同期のスナップショット・出来事・集計・外部提出に入れない。
 * 候補者：候補者ID → {氏名, 次回アクション, メモ}、選考：selectionKey → {次の一手}
 */
export async function readPrivate(read: SheetReader, src: SheetSource) {
  const get = (rs: string[]) => Promise.all(rs.map(r => read(src.spreadsheetId, r)));
  const [c, s] = await Promise.all([get(PRIVATE_RANGES.candidate), get(PRIVATE_RANGES.selection)]);
  const cand = new Map<string, Fields>();
  for (const r of joinColumns(c).slice(1)) {
    const id = String(r[0] ?? '').trim();
    if (id) cand.set(id, { '氏名': String(r[1] ?? ''), '次回アクション': String(r[2] ?? ''), 'メモ': String(r[3] ?? '') });
  }
  const sel = new Map<string, Fields>();
  for (const r of joinColumns(s).slice(1)) {
    const id = String(r[0] ?? '').trim();
    if (id) sel.set(selectionKey({ '候補者ID': id, '企業名': String(r[1] ?? '').trim(), '求人名': String(r[2] ?? '').trim() }), { '次の一手': String(r[3] ?? '') });
  }
  return { cand, sel };
}
export type PrivateText = Awaited<ReturnType<typeof readPrivate>>;
