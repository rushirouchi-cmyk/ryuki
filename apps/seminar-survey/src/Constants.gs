/**
 * Constants.gs
 * 旭化成ホームズ WEBセミナー 終了後アンケート
 *
 * アンケートの選択肢定義・シート定義を 1 箇所に集約する。
 * フロントエンドへは WebApp.gs の buildBootstrap_() 経由で配信するため、
 * 選択肢のラベルをクライアント側に二重定義しない。
 */

/** アプリ識別子（回答ID の接頭辞・ロックキー等に使用） */
var APP_CODE = 'AKH-SEM';

/** シート名 */
var SHEET = {
  RESPONSES: '回答一覧',
  DASHBOARD: '集計ダッシュボード',
  SHORTLIST: '選考希望者一覧',
  TOKENS: '_送信トークン' // 二重送信防止用（非表示・運用者も通常触らない）
};

/** 回答一覧シートの列定義（順序がそのまま列順になる） */
var RESPONSE_COLUMNS = [
  { key: 'responseId', header: '回答ID', width: 150 },
  { key: 'submittedAt', header: '回答日時', width: 150 },
  { key: 'routeLabel', header: '参加経路', width: 120 },
  { key: 'mediaLabel', header: '利用スカウト媒体', width: 150 },
  { key: 'satisfactionLabel', header: 'セミナー満足度', width: 180 },
  { key: 'intentLabel', header: '選考意向', width: 200 },
  { key: 'questions', header: '質問・不明点', width: 320 },
  { key: 'agentCompany', header: 'エージェント会社名', width: 180 },
  { key: 'agentPerson', header: '担当エージェント名', width: 150 },
  { key: 'candidateName', header: '候補者氏名', width: 130 },
  { key: 'email', header: 'メールアドレス', width: 200 },
  { key: 'phone', header: '電話番号', width: 130 },
  { key: 'contactWishLabel', header: '追加案内希望', width: 120 },
  { key: 'consentLabel', header: '個人情報利用同意', width: 130 },
  // --- ここから先は採用担当者が手入力で運用する列（O〜R） ---
  { key: 'opStatus', header: '対応ステータス', width: 130, manual: true },
  { key: 'opOwner', header: '対応担当者', width: 120, manual: true },
  { key: 'opLastDate', header: '最終対応日', width: 120, manual: true },
  { key: 'opMemo', header: '対応メモ', width: 300, manual: true },
  // --- 仕様の A〜R に加えた拡張列（経路不明の認知経路・媒体「その他」詳細の保存先） ---
  { key: 'supplement', header: '補足（媒体その他・認知経路）', width: 260 }
];

/** 対応ステータス（O列）のプルダウン候補 */
var OP_STATUS_OPTIONS = ['未対応', '確認中', 'エージェント確認待ち', '案内済み', '選考中', '対応完了', '対応不要'];

/**
 * 選択肢マスタ。
 * code  : クライアント／サーバー間で受け渡す内部値（ホワイトリスト検証に使用）
 * label : スプレッドシートおよび画面に表示する日本語ラベル
 */
var CHOICES = {
  route: [
    { code: 'AGENT', label: 'エージェント経由', screenLabel: '人材紹介エージェントから案内された' },
    { code: 'DIRECT', label: '自社スカウト経由', screenLabel: '旭化成ホームズから直接スカウトを受けた' },
    { code: 'UNKNOWN', label: '経路不明', screenLabel: 'その他・わからない' }
  ],
  satisfaction: [
    { code: 'VERY_USEFUL', label: '非常に参考になった' },
    { code: 'USEFUL', label: '参考になった' },
    { code: 'NEUTRAL', label: 'どちらともいえない' },
    { code: 'NOT_AS_EXPECTED', label: '期待していた内容とは異なった' }
  ],
  intent: [
    { code: 'APPLY', label: 'ぜひ選考に進みたい' },
    { code: 'POSITIVE', label: '前向きに検討したい' },
    { code: 'NEED_INFO', label: '追加情報を確認してから判断したい' },
    { code: 'NO_APPLY', label: '現時点では選考を希望しない' }
  ],
  media: [
    { code: 'OPENWORK', label: 'OpenWork' },
    { code: 'BIZREACH', label: 'ビズリーチ' },
    { code: 'RECRUIT_DIRECT', label: 'リクルートダイレクトスカウト' },
    { code: 'OTHER', label: 'その他' },
    { code: 'UNKNOWN', label: '覚えていない' }
  ]
};

/** 追加案内希望（M列）・同意（N列）の表示値 */
var LABEL_CONTACT_WISH = { yes: '希望する', no: '希望しない', na: '—' };
var LABEL_CONSENT = { yes: '同意', no: '' };

/** 自由記述・テキスト入力の最大長（サーバー側で検証する） */
var MAX_LEN = {
  questions: 2000,
  agentCompany: 200,
  agentPerson: 100,
  candidateName: 100,
  email: 254,
  phone: 30,
  supplement: 500,
  clientToken: 64
};

/**
 * code から label を引く。未知の code は null（＝不正値）を返す。
 * @param {string} group CHOICES のキー
 * @param {string} code
 * @return {?string}
 */
function labelOf_(group, code) {
  var list = CHOICES[group] || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].code === code) return list[i].label;
  }
  return null;
}

/** 回答一覧シートのヘッダー行配列 */
function responseHeaders_() {
  return RESPONSE_COLUMNS.map(function (c) { return c.header; });
}

/**
 * 列 key から A1 表記の列文字を返す（例: 'intentLabel' -> 'F'）。
 * @param {string} key
 * @return {string}
 */
function columnLetter_(key) {
  for (var i = 0; i < RESPONSE_COLUMNS.length; i++) {
    if (RESPONSE_COLUMNS[i].key === key) return numberToColumnLetter_(i + 1);
  }
  throw new Error('未定義の列キーです: ' + key);
}

/** 1 -> A, 27 -> AA */
function numberToColumnLetter_(num) {
  var s = '';
  while (num > 0) {
    var mod = (num - 1) % 26;
    s = String.fromCharCode(65 + mod) + s;
    num = Math.floor((num - mod) / 26);
  }
  return s;
}
