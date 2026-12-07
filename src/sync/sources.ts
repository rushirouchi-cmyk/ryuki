/**
 * 同期元（CA別の転職者管理シート）と、読み込む列。
 * 読み込みの時点で許可リストの列だけを取りにいく（氏名・現職会社名・メモ・自由記入の列は読まない）。
 * 列の位置は docs/SHEET_SCHEMA.md の「CA別ファイル」と同じ。
 */
export interface SheetSource {
  /** 担当CA（ファイルの持ち主）。シートの「担当者」列はこの値でなければならない */
  ca: string;
  spreadsheetId: string;
  /** このCAが新しく使う候補者IDの範囲 */
  idFrom: number;
}

export const SOURCES: SheetSource[] = [
  { ca: '後内', spreadsheetId: '1kZOceaaw2C3-ib5ILi4JIbUVcpAOPKM-sZijCvmTC2s', idFrom: 1001 },
  { ca: '木森', spreadsheetId: '19jaIPzd-BUBoWGumKafBzoHNoKkQvkNdQN1WzkJibE8', idFrom: 2001 },
  { ca: '金本', spreadsheetId: '1dHHf7Wbp7MiHed6WXCYt8-YO6iZhAYXcEho26mygdC0', idFrom: 3001 },
];

/** 候補者タブ：A=候補者ID, C〜E=担当者・流入元・初回面談日, G〜L=年収〜次回接点日, W〜AE=面談・職種コード */
export const CANDIDATE_RANGES = ['候補者!A1:A', '候補者!C1:E', '候補者!G1:L', '候補者!W1:AE'];
/** 選考タブ：A=候補者ID, C〜R=担当者〜辞退理由, T=次の一手の期限（B=氏名, S=次の一手 は読まない） */
export const SELECTION_RANGES = ['選考!A1:A', '選考!C1:R', '選考!T1:T'];

/** シートの範囲を読む関数。プレビューではコネクタ、本番ではサーバー側のGoogle APIを使う */
export type SheetReader = (spreadsheetId: string, range: string) => Promise<string[][]>;
