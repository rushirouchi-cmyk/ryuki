/**
 * 同期元（CA別の転職者管理シート）と、読み込む列。
 * 読み込みの時点で許可リストの列だけを取りにいく（氏名・現職会社名・メモ・自由記入の列は読まない。氏名と自由記入は顧客管理画面だけが PRIVATE_RANGES で別に読む）。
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
/** 職種コードタブ（コード表。候補者の情報は入っていない）：A=コード, B=大区分, C=小区分, D=重点職種, E=備考（M7） */
export const CODE_TABLE_RANGE = '職種コード!A1:E';
/** 選考タブ：A=候補者ID, C〜R=担当者〜辞退理由, T=次の一手の期限（B=氏名, S=次の一手 は読まない） */
export const SELECTION_RANGES = ['選考!A1:A', '選考!C1:R', '選考!T1:T'];

/** シートの範囲を読む関数。プレビューではコネクタ、本番ではサーバー側のGoogle APIを使う */
export type SheetReader = (spreadsheetId: string, range: string) => Promise<string[][]>;

/** シートに書き込む関数（値は「手入力と同じ」扱いで日付・数値に変換される）。プレビューではコネクタの update_values */
export type SheetWriter = (spreadsheetId: string, range: string, values: string[][]) => Promise<void>;

/**
 * 顧客管理画面から書き込んでよい列（列記号）。数式の列（候補者 O〜V・AE、選考 B・C・U〜）と現職会社名には書かない。
 * 氏名・次回アクション・メモ・次の一手は顧客管理画面で表示・編集するだけで、同期・集計・外部提出には入れない（DECISIONS.md D-33・D-38）。
 */
export const CANDIDATE_WRITABLE: Record<string, string> = {
  '氏名': 'B', '流入元': 'D', '初回面談日': 'E', '活動状況': 'K', '次回接点日': 'L', '次回アクション': 'M', 'メモ': 'N',
  '面談日程確定日': 'W', '面談予定日': 'X', '面談結果': 'Y',
};
export const SELECTION_WRITABLE: Record<string, string> = {
  'ステージ': 'F', '提案日': 'G', '推薦日': 'H', '初回面接日': 'I', '面接回数': 'J', '次回面接日': 'K',
  '内定日': 'L', '承諾日': 'M', '入社予定日': 'N', '入社日': 'O', '提示年収(万円)': 'P', '手数料率(空欄は標準)': 'Q',
  '辞退・不採用の理由': 'R', '次の一手': 'S', '次の一手の期限': 'T',
};
/** 新しい選考の行で書く列（D〜G は連続） */
export const NEW_SELECTION_COLUMNS = ['企業名', '求人名', 'ステージ', '提案日'] as const;
/** 数式が入っている最終行（CA別シートは500行目まで。STATUS.md 課題8） */
export const LAST_FORMULA_ROW = 501;

/** 新しい候補者の行で書く列（B〜E と K〜L。A の候補者IDは空き行に振ってあればそれを使う） */
export const NEW_CANDIDATE_COLUMNS = ['氏名', '流入元', '初回面談日', '活動状況', '次回接点日'] as const;

/**
 * 顧客管理画面だけが読む列：氏名と自由記入（候補者 B・M・N、選考 S）。
 * 同期の CANDIDATE_RANGES / SELECTION_RANGES には入れない（同期・出来事・集計・外部提出に入らない）。
 */
export const PRIVATE_RANGES = { candidate: ['候補者!A1:B', '候補者!M1:N'], selection: ['選考!A1:A', '選考!D1:E', '選考!S1:S'] };
