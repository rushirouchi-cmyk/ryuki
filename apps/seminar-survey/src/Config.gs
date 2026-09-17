/**
 * Config.gs
 * スクリプトプロパティによる運用設定。
 *
 * 秘匿情報・環境依存値をソースコードへ埋め込まないため、
 * 保存先スプレッドシートやプライバシーポリシー URL は
 * すべてスクリプトプロパティから読み込む。
 * （フロントエンドには値を配信しない設定は buildBootstrap_() に含めない）
 */

/** 設定キー定義。required:true は未設定のまま公開してはいけない項目。 */
var CONFIG_KEYS = [
  {
    key: 'SPREADSHEET_ID',
    required: true,
    label: '保存先スプレッドシートID',
    hint: '回答を保存する Google スプレッドシートの ID（URL の /d/ と /edit の間）。'
  },
  {
    key: 'PRIVACY_POLICY_URL',
    required: true,
    label: 'プライバシーポリシーURL',
    hint: '個人情報の取扱いを示すページの URL。https:// から始まる URL を設定する。'
  },
  {
    key: 'DATA_RETENTION_MONTHS',
    required: true,
    label: '回答データの保存期間（月）',
    hint: '取得した個人情報を保持する期間。例: 12'
  },
  {
    key: 'CONTACT_WINDOW',
    required: true,
    label: '問い合わせ窓口の表示名',
    hint: '例: 旭化成ホームズ株式会社 人事部 中途採用担当'
  },
  {
    key: 'CONTACT_EMAIL',
    required: true,
    label: '問い合わせ窓口のメールアドレス',
    hint: '候補者からの問い合わせを受け付けるアドレス。'
  },
  {
    key: 'SEMINAR_NAME',
    required: false,
    defaultValue: '集合住宅・資産コンサル営業 WEBセミナー',
    label: 'セミナー名',
    hint: '画面上の表示に使用する。'
  },
  {
    key: 'SEMINAR_DATE',
    required: false,
    defaultValue: '2026年9月17日',
    label: 'セミナー開催日',
    hint: '画面上の表示に使用する。'
  },
  {
    key: 'TOKEN_RETENTION_DAYS',
    required: false,
    defaultValue: '30',
    label: '二重送信防止トークンの保持日数',
    hint: '既定 30 日。過ぎたトークン行は保存処理時に自動削除する。'
  }
];

/**
 * 設定値を取得する。
 * @return {!Object<string,string>}
 */
function getConfig_() {
  var props = PropertiesService.getScriptProperties().getProperties();
  var conf = {};
  CONFIG_KEYS.forEach(function (def) {
    var raw = props[def.key];
    var value = (raw === undefined || raw === null) ? '' : String(raw).trim();
    if (!value && def.defaultValue) value = def.defaultValue;
    conf[def.key] = value;
  });
  return conf;
}

/**
 * 公開前に必要な設定が揃っているか検証する。
 * @return {{ok: boolean, missing: !Array<!Object>, config: !Object}}
 */
function validateConfig_() {
  var conf = getConfig_();
  var missing = [];
  CONFIG_KEYS.forEach(function (def) {
    if (!def.required) return;
    var value = conf[def.key];
    if (!value) {
      missing.push({ key: def.key, label: def.label, hint: def.hint, reason: '未設定' });
      return;
    }
    if (def.key === 'PRIVACY_POLICY_URL' && !/^https:\/\/[^\s]+$/.test(value)) {
      missing.push({ key: def.key, label: def.label, hint: def.hint, reason: 'https:// で始まる URL を設定してください' });
    }
    if (def.key === 'DATA_RETENTION_MONTHS' && !/^[1-9][0-9]{0,2}$/.test(value)) {
      missing.push({ key: def.key, label: def.label, hint: def.hint, reason: '1〜999 の月数を数値で設定してください' });
    }
    if (def.key === 'CONTACT_EMAIL' && !isValidEmail_(value)) {
      missing.push({ key: def.key, label: def.label, hint: def.hint, reason: 'メールアドレスの形式が不正です' });
    }
  });
  return { ok: missing.length === 0, missing: missing, config: conf };
}

/**
 * 保存先スプレッドシートを開く。未設定・権限不足・ID 誤りはすべて
 * 運用者が原因を判別できるメッセージにしてから投げる。
 * @return {!Spreadsheet}
 */
function openSpreadsheet_() {
  var id = getConfig_().SPREADSHEET_ID;
  if (!id) {
    throw new ConfigError_('スプレッドシートが未設定です。スクリプトプロパティ SPREADSHEET_ID を設定してください。');
  }
  try {
    return SpreadsheetApp.openById(id);
  } catch (e) {
    throw new ConfigError_('スプレッドシート（ID: ' + maskId_(id) + '）を開けませんでした。ID の誤り、または実行ユーザーに編集権限がない可能性があります。');
  }
}

/** 設定不備を表す例外。ログ・画面表示で個人情報を含まない。 */
function ConfigError_(message) {
  var err = new Error(message);
  err.name = 'ConfigError';
  return err;
}

/** ログ出力用に ID を部分マスクする（全量をログに残さない） */
function maskId_(id) {
  var s = String(id);
  if (s.length <= 8) return '****';
  return s.slice(0, 4) + '…' + s.slice(-4);
}

/**
 * 設定を一括で書き込む補助関数（導入時に運用者がエディタから実行する）。
 * 実行後、値そのものはログに出力しない。
 * @param {!Object<string,string>} values
 */
function setConfig(values) {
  if (!values || typeof values !== 'object') {
    throw new Error('setConfig({SPREADSHEET_ID: "...", ...}) の形式で指定してください。');
  }
  var allowed = {};
  CONFIG_KEYS.forEach(function (d) { allowed[d.key] = true; });
  var toSet = {};
  Object.keys(values).forEach(function (k) {
    if (!allowed[k]) throw new Error('未知の設定キーです: ' + k);
    toSet[k] = String(values[k]).trim();
  });
  PropertiesService.getScriptProperties().setProperties(toSet, false);
  Logger.log('設定を更新しました: ' + Object.keys(toSet).join(', '));
  return showConfigStatus();
}

/**
 * 現在の設定状況を人が読める形で返す（値はマスクして出力する）。
 * @return {string}
 */
function showConfigStatus() {
  var result = validateConfig_();
  var lines = ['--- アンケートシステム設定状況 ---'];
  CONFIG_KEYS.forEach(function (def) {
    var v = result.config[def.key];
    var shown = !v ? '(未設定)' : (def.key === 'SPREADSHEET_ID' ? maskId_(v) : v);
    lines.push((def.required ? '[必須] ' : '[任意] ') + def.label + ' (' + def.key + '): ' + shown);
  });
  if (result.ok) {
    lines.push('=> 必須設定はすべて揃っています。公開可能です。');
  } else {
    lines.push('=> 未完了の必須設定が ' + result.missing.length + ' 件あります:');
    result.missing.forEach(function (m) { lines.push('   - ' + m.label + ' (' + m.key + '): ' + m.reason); });
  }
  var text = lines.join('\n');
  Logger.log(text);
  return text;
}
