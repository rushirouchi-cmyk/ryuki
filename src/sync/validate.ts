/**
 * 取り込み前の検証（docs/DESIGN.md 論点2：不正な値は取り込まずCAに返す）。
 * 問題のある行は取り込まず、どの行のどの列かを返す。メッセージに氏名などの個人情報は入れない。
 */
import { CHANNELS } from '../metrics/channel';
import { MEETING_RESULTS } from '../metrics/hr';
import { ymd, type Row } from '../ingest/util';
import type { RawSheet } from './read';

export const STAGES = ['提案', '推薦・書類選考中', '面接', '内定', '内定承諾', '入社', '辞退', '不採用'] as const;
export const ACTIVITY = ['活動中', '保留', '決定', '終了'] as const;

export const CAND_DATES = ['初回面談日', '次回接点日', '面談日程確定日', '面談予定日'];
export const SEL_DATES = ['提案日', '推薦日', '初回面接日', '次回面接日', '内定日', '承諾日', '入社予定日', '入社日', '次の一手の期限'];

/** ステージごとに入っていなければならない日付・理由 */
export const REQUIRED_BY_STAGE: Record<string, string[]> = {
  '提案': ['提案日'],
  '推薦・書類選考中': ['提案日', '推薦日'],
  '面接': ['提案日', '推薦日', '初回面接日'],
  '内定': ['提案日', '推薦日', '初回面接日', '内定日'],
  '内定承諾': ['提案日', '推薦日', '初回面接日', '内定日', '承諾日'],
  '入社': ['提案日', '推薦日', '初回面接日', '内定日', '承諾日', '入社日'],
  '辞退': ['提案日', '辞退・不採用の理由'],
  '不採用': ['提案日', '辞退・不採用の理由'],
};

export interface Issue {
  ca: string;
  sheet: '候補者' | '選考';
  row: number;
  /** 候補者ID（分かる場合） */
  id: string;
  column: string;
  message: string;
  /** error＝その行は取り込まない、warn＝取り込むが直してほしい */
  level: 'error' | 'warn';
}

export type CleanRow = Row & { _ca: string };
export interface Validated { candidates: CleanRow[]; selections: CleanRow[]; issues: Issue[] }

const clean = ({ _row, ...r }: Row, ca: string): CleanRow => ({ ...r, _ca: ca });

/** 日付の列を 'YYYY-MM-DD' に直す。読めない値は issue にする */
function normDates(r: Row, cols: string[], bad: (col: string) => void) {
  for (const c of cols) {
    const v = (r[c] ?? '').trim();
    if (!v) continue;
    const d = ymd(v);
    if (d) r[c] = d; else bad(c);
  }
}

export function validate(raw: RawSheet): Validated {
  const ca = raw.source.ca;
  const issues: Issue[] = [];
  const candidates: CleanRow[] = [];
  const seen = new Set<string>();

  for (const r of raw.candidates) {
    const id = (r['候補者ID'] ?? '').trim();
    const filled = Object.entries(r).some(([k, v]) => k !== '_row' && k !== '候補者ID' && k !== '重点職種（確定）' && v.trim() !== '');
    if (!filled) continue; // IDだけ振ってある空き行
    const errs: Issue[] = [];
    const add = (column: string, message: string, level: Issue['level'] = 'error') =>
      errs.push({ ca, sheet: '候補者', row: Number(r._row), id, column, message, level });

    if (!id) add('候補者ID', '候補者IDが空です');
    else if (seen.has(id)) add('候補者ID', '同じ候補者IDが2行あります');
    if (r['担当者'] !== ca) add('担当者', r['担当者'] ? `このファイルの担当者は「${ca}」です` : '担当者が空です');
    if (r['流入元'] && !(CHANNELS as readonly string[]).includes(r['流入元'])) add('流入元', '流入元は5つの選択肢から選びます');
    if (!r['流入元']) add('流入元', '流入元が空です（集計では「未設定」になります）', 'warn');
    if (r['面談結果'] && !(MEETING_RESULTS as readonly string[]).includes(r['面談結果'])) add('面談結果', '面談結果は 着座／不着座／日程変更／辞退 から選びます');
    if (r['活動状況'] && !(ACTIVITY as readonly string[]).includes(r['活動状況'])) add('活動状況', '活動状況の値が選択肢にありません');
    const row = { ...r };
    normDates(row, CAND_DATES, c => add(c, '日付として読めません'));
    if (row['面談結果'] && !row['面談日程確定日']) add('面談日程確定日', '面談結果があるのに面談日程確定日が空です', 'warn');

    issues.push(...errs);
    if (id) seen.add(id);
    if (!errs.some(e => e.level === 'error')) candidates.push(clean(row, ca));
  }

  const ids = new Set(candidates.map(c => c['候補者ID']));
  const allIds = new Set(raw.candidates.map(c => (c['候補者ID'] ?? '').trim()));
  const selections: CleanRow[] = [];
  const keys = new Set<string>();
  for (const r of raw.selections) {
    const id = (r['候補者ID'] ?? '').trim();
    const errs: Issue[] = [];
    const add = (column: string, message: string, level: Issue['level'] = 'error') =>
      errs.push({ ca, sheet: '選考', row: Number(r._row), id, column, message, level });

    if (!id) add('候補者ID', '候補者IDが空です');
    else if (!allIds.has(id)) add('候補者ID', 'この候補者IDは候補者シートにありません');
    else if (!ids.has(id)) add('候補者ID', '候補者シートの行に問題があるため取り込めません');
    if (!r['企業名']) add('企業名', '企業名が空です');
    const stage = r['ステージ'] ?? '';
    if (!stage) add('ステージ', 'ステージが空です');
    else if (!(STAGES as readonly string[]).includes(stage)) add('ステージ', 'ステージの値が選択肢にありません');
    const row = { ...r };
    normDates(row, SEL_DATES, c => add(c, '日付として読めません'));
    for (const c of REQUIRED_BY_STAGE[stage] ?? []) if (!row[c]) add(c, `ステージ「${stage}」なら${c}が必要です`, 'warn');
    const key = `${id}|${row['企業名']}|${row['求人名']}`;
    if (keys.has(key)) add('求人名', '同じ企業・求人の選考が2行あります');

    issues.push(...errs);
    keys.add(key);
    if (!errs.some(e => e.level === 'error')) selections.push(clean(row, ca));
  }
  return { candidates, selections, issues };
}

/** 選考を一意に指す鍵（シートに選考IDがないため、候補者ID＋企業名＋求人名） */
export const selectionKey = (s: Row) => `${s['候補者ID']}|${s['企業名']}|${s['求人名'] ?? ''}`;
