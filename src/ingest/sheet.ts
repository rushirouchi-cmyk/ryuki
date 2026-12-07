/**
 * 管理シート（転職者管理シート）の値 → 行。
 * 取り込む列は許可リスト方式（docs/DESIGN.md 論点4）。メモ・現職会社名・氏名・連絡先・自由記入（次回アクション・次の一手）は入れない。
 * 列名は docs/SHEET_SCHEMA.md に合わせる。列を足すときはここに追加する。
 */
import type { Row } from './util';

export const CANDIDATE_COLUMNS = [
  '候補者ID', '担当者', '流入元', '初回面談日', '現年収(万円)', '希望年収(万円)',
  '返信企業', '返信求人', '活動状況', '次回接点日',
  '面談日程確定日', '面談予定日', '面談結果', '応募求人コード',
  '仮コード（主）', '確定コード（主）', '確定コード（副1）', '確定コード（副2）', '重点職種（確定）',
] as const;

export const SELECTION_COLUMNS = [
  '候補者ID', '担当者', '企業名', '求人名', 'ステージ', '提案日', '推薦日', '初回面接日', '面接回数',
  '次回面接日', '内定日', '承諾日', '入社予定日', '入社日', '提示年収(万円)', '手数料率(空欄は標準)',
  '辞退・不採用の理由', '次の一手の期限',
] as const;

/** 1行目を見出しとして行オブジェクトにする。許可リストにない列は捨てる。空行は除く */
export function table(values: unknown[][], allow: readonly string[]): Row[] {
  const head = (values[0] ?? []).map(v => String(v ?? ''));
  const keep = head.map((k, i) => [k, i] as const).filter(([k]) => allow.includes(k));
  return values.slice(1)
    .map(r => {
      const o: Row = {};
      for (const [k, i] of keep) o[k] = r[i] == null ? '' : String(r[i]);
      return o;
    })
    .filter(o => Object.values(o).some(v => v.trim() !== ''));
}
