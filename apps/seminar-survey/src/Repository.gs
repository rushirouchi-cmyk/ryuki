/**
 * Repository.gs
 * 回答データの保存（排他制御・二重登録防止・回答ID発行）。
 *
 * 保存はすべてサーバー側で実行し、クライアントからは
 * スプレッドシート ID もアクセストークンも一切参照できない。
 */

/** ロック待ち時間（ミリ秒） */
var LOCK_TIMEOUT_MS = 20000;

/**
 * 回答を保存する。
 *
 * 二重登録防止:
 *   クライアントが 1 回の回答につき 1 つ発行する clientToken を鍵に、
 *   非表示シート（_送信トークン）へ記録する。同じトークンで再送された場合は
 *   新しい行を作らず、既に発行済みの回答IDをそのまま返す（冪等）。
 *   これにより「通信エラー後の再送」「ボタン二度押し」の両方で行が重複しない。
 *
 * @param {!Object} record validateSubmission_() で正規化済みのレコード
 * @return {{responseId: string, duplicated: boolean}}
 */
function saveResponse_(record) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) {
    throw new Error('LOCK_TIMEOUT');
  }
  try {
    var ss = openSpreadsheet_();
    var responses = ss.getSheetByName(SHEET.RESPONSES);
    var tokens = ss.getSheetByName(SHEET.TOKENS);
    if (!responses || !tokens) {
      throw ConfigError_('保存先シートが見つかりません。Apps Script エディタで initializeSpreadsheet() を実行してください。');
    }

    // --- 既に同じトークンで保存済みなら、その回答IDを返して終了 ---
    var existing = findTokenRow_(tokens, record.clientToken);
    if (existing) {
      return { responseId: existing.responseId, duplicated: true };
    }

    var now = new Date();
    var responseId = generateResponseId_(now);
    var row = buildRow_(record, responseId, now);

    var targetRow = responses.getLastRow() + 1;
    ensureCapacity_(responses, targetRow);
    responses.getRange(targetRow, 1, 1, row.length).setValues([row]);
    tokens.appendRow([record.clientToken, responseId, now]);
    pruneTokens_(tokens, now);
    SpreadsheetApp.flush();

    return { responseId: responseId, duplicated: false };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 書き込み先の行がシートの行数上限を超える場合、行を追加して領域を確保する。
 * （新規スプレッドシートの既定 1000 行を超える回答数でも保存できるようにする）
 * @param {!Sheet} sheet
 * @param {number} neededRow
 */
function ensureCapacity_(sheet, neededRow) {
  var max = sheet.getMaxRows();
  if (neededRow <= max) return;
  // 直前の行から書式・入力規則を引き継ぐため、最終行の後ろに追加する
  sheet.insertRowsAfter(max, Math.max(100, neededRow - max));
}

/**
 * レコードを回答一覧の 1 行に変換する。
 * 数式インジェクション対策は書き込み直前のここで一括適用する。
 *
 * @param {!Object} record
 * @param {string} responseId
 * @param {!Date} now
 * @return {!Array<*>}
 */
function buildRow_(record, responseId, now) {
  var values = {
    responseId: responseId,
    submittedAt: now, // シートのタイムゾーン（Asia/Tokyo）で表示される
    routeLabel: record.routeLabel,
    mediaLabel: record.mediaLabel,
    satisfactionLabel: record.satisfactionLabel,
    intentLabel: record.intentLabel,
    questions: record.questions,
    agentCompany: record.agentCompany,
    agentPerson: record.agentPerson,
    candidateName: record.candidateName,
    email: record.email,
    phone: record.phone,
    contactWishLabel: record.contactWishLabel,
    consentLabel: record.consentLabel,
    opStatus: record.intent === 'APPLY' ? OP_STATUS_OPTIONS[0] : '', // 選考希望者は「未対応」で起票
    opOwner: '',
    opLastDate: '',
    opMemo: '',
    supplement: record.supplement
  };
  return RESPONSE_COLUMNS.map(function (col) {
    return sanitizeForSheet_(values[col.key]);
  });
}

/**
 * 回答ID をサーバー側で発行する。
 * 形式: AKH-SEM-20260917-XXXXXXXX（日付 + ランダム 8 桁）
 * ランダム部は UUID 由来のため、同時実行でも衝突しない。
 *
 * @param {!Date} now
 * @return {string}
 */
function generateResponseId_(now) {
  var datePart = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyyMMdd');
  var randomPart = Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
  return APP_CODE + '-' + datePart + '-' + randomPart;
}

/**
 * 送信トークンを検索する。
 * @param {!Sheet} tokens
 * @param {string} token
 * @return {?{row: number, responseId: string}}
 */
function findTokenRow_(tokens, token) {
  var lastRow = tokens.getLastRow();
  if (lastRow < 2) return null;
  var values = tokens.getRange(2, 1, lastRow - 1, 2).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === token) {
      return { row: i + 2, responseId: String(values[i][1]) };
    }
  }
  return null;
}

/**
 * 保持期間を過ぎたトークン行を削除する（個人情報は含まないが不要に残さない）。
 * @param {!Sheet} tokens
 * @param {!Date} now
 */
function pruneTokens_(tokens, now) {
  var days = parseInt(getConfig_().TOKEN_RETENTION_DAYS, 10);
  if (!days || days < 1) days = 30;
  var threshold = now.getTime() - days * 24 * 60 * 60 * 1000;
  var lastRow = tokens.getLastRow();
  if (lastRow < 2) return;
  var values = tokens.getRange(2, 3, lastRow - 1, 1).getValues();
  // 下から走査して古い行を削除する（行番号のズレを避ける）
  for (var i = values.length - 1; i >= 0; i--) {
    var recorded = values[i][0];
    var time = (recorded instanceof Date) ? recorded.getTime() : Date.parse(recorded);
    if (time && time < threshold) tokens.deleteRow(i + 2);
  }
}
