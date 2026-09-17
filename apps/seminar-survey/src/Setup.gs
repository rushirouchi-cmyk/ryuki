/**
 * Setup.gs
 * スプレッドシート初期化・集計ダッシュボード・選考希望者一覧の構築。
 *
 * 運用者が Apps Script エディタから initializeSpreadsheet() を 1 回実行すれば、
 * 3 シート（＋二重送信防止用の非表示シート）がすべて作られる。
 * 再実行しても既存の回答データは削除しない（冪等）。
 */

/** 回答一覧の列を A1 表記のフル参照にする（例: "'回答一覧'!C2:C"） */
function respCol_(key) {
  return "'" + SHEET.RESPONSES + "'!" + columnLetter_(key) + '2:' + columnLetter_(key);
}

/** COUNTIF 数式を組み立てる */
function countIf_(key, label) {
  return '=COUNTIF(' + respCol_(key) + ',"' + label + '")';
}

/** COUNTIFS 数式（2 条件）を組み立てる */
function countIfs2_(key1, label1, key2, label2) {
  return '=COUNTIFS(' + respCol_(key1) + ',"' + label1 + '",' + respCol_(key2) + ',"' + label2 + '")';
}

/** 回答総数（回答ID 列の非空セル数） */
function countAllFormula_() {
  return '=COUNTA(' + respCol_('responseId') + ')';
}

/**
 * メインの初期化関数。Apps Script エディタから実行する。
 * @return {string} 実行結果サマリ
 */
function initializeSpreadsheet() {
  var check = validateConfig_();
  if (!check.config.SPREADSHEET_ID) {
    throw ConfigError_('SPREADSHEET_ID が未設定です。先に setConfig({SPREADSHEET_ID: "..."}) を実行してください。');
  }
  var ss = openSpreadsheet_();
  ss.setSpreadsheetTimeZone('Asia/Tokyo'); // 回答日時を日本時間で記録・表示する

  var responses = setupResponsesSheet_(ss);
  setupDashboardSheet_(ss);
  setupShortlistSheet_(ss);
  setupTokenSheet_(ss);
  removeDefaultSheet_(ss);

  var lines = [
    'スプレッドシートを初期化しました。',
    '  - ' + SHEET.RESPONSES + '（既存の回答 ' + Math.max(0, responses.getLastRow() - 1) + ' 件は保持）',
    '  - ' + SHEET.DASHBOARD,
    '  - ' + SHEET.SHORTLIST,
    '  - ' + SHEET.TOKENS + '（非表示／二重送信防止用）',
    'タイムゾーン: ' + ss.getSpreadsheetTimeZone()
  ];
  if (!check.ok) {
    lines.push('');
    lines.push('【注意】公開前に未設定の必須項目があります:');
    check.missing.forEach(function (m) { lines.push('  - ' + m.label + ' (' + m.key + '): ' + m.reason); });
  }
  var text = lines.join('\n');
  Logger.log(text);
  return text;
}

/** シートを取得（無ければ作成） */
function ensureSheet_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  return sheet;
}

/** 回答一覧シートの構築（ヘッダー・書式・プルダウン） */
function setupResponsesSheet_(ss) {
  var sheet = ensureSheet_(ss, SHEET.RESPONSES);
  var headers = responseHeaders_();

  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  var header = sheet.getRange(1, 1, 1, headers.length);
  header.setFontWeight('bold').setBackground('#f0ece4').setVerticalAlignment('middle').setWrap(true);
  sheet.setFrozenRows(1);

  // 手入力列（O〜R）はヘッダー色を変えて自動保存列と区別する
  RESPONSE_COLUMNS.forEach(function (col, i) {
    if (col.manual) sheet.getRange(1, i + 1).setBackground('#e6eef5');
    sheet.setColumnWidth(i + 1, col.width);
  });

  // 回答日時を日本時間表記で表示
  sheet.getRange(2, RESPONSE_COLUMNS.map(function (c) { return c.key; }).indexOf('submittedAt') + 1, Math.max(sheet.getMaxRows() - 1, 1), 1)
    .setNumberFormat('yyyy/mm/dd hh:mm:ss');

  // 対応ステータス列にプルダウンを設定
  var statusColIndex = RESPONSE_COLUMNS.map(function (c) { return c.key; }).indexOf('opStatus') + 1;
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(OP_STATUS_OPTIONS, true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange(2, statusColIndex, Math.max(sheet.getMaxRows() - 1, 1), 1).setDataValidation(rule);

  // 最終対応日を日付表記に
  var lastDateColIndex = RESPONSE_COLUMNS.map(function (c) { return c.key; }).indexOf('opLastDate') + 1;
  sheet.getRange(2, lastDateColIndex, Math.max(sheet.getMaxRows() - 1, 1), 1).setNumberFormat('yyyy/mm/dd');

  return sheet;
}

/**
 * 集計ダッシュボードの構築。
 * 値の複製ではなく回答一覧を参照する数式のみを書き込むため、
 * 回答が追加されれば自動で最新化される。
 */
function setupDashboardSheet_(ss) {
  var sheet = ensureSheet_(ss, SHEET.DASHBOARD);
  sheet.clear();
  sheet.clearFormats();

  var R = 'routeLabel', I = 'intentLabel', M = 'mediaLabel';
  var routeAgent = labelOf_('route', 'AGENT');
  var routeDirect = labelOf_('route', 'DIRECT');
  var routeUnknown = labelOf_('route', 'UNKNOWN');
  var apply = labelOf_('intent', 'APPLY');
  var positive = labelOf_('intent', 'POSITIVE');
  var needInfo = labelOf_('intent', 'NEED_INFO');
  var noApply = labelOf_('intent', 'NO_APPLY');

  var rows = [];
  function push(values) { rows.push(values); }

  push(['集計ダッシュボード（数式による自動集計）', '', '', '', '', '']);
  push(['最終初期化', Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'), '', '', '', '']);
  push(['※ 本シートの数値はいずれも「アンケート回答者」を母数とした集計です。アンケート未回答者がいるため、回答数をセミナー参加人数として扱わないでください。', '', '', '', '', '']);
  push(['', '', '', '', '', '']);

  push(['1. 全体集計', '', '', '', '', '']);
  push(['項目', '件数', '', '', '', '']);
  push(['アンケート総回答数', countAllFormula_(), '', '', '', '']);
  push(['エージェント経由の回答数', countIf_(R, routeAgent), '', '', '', '']);
  push(['直接スカウト経由の回答数', countIf_(R, routeDirect), '', '', '', '']);
  push(['経路不明の回答数', countIf_(R, routeUnknown), '', '', '', '']);
  push(['選考希望者数（' + apply + '）', countIf_(I, apply), '', '', '', '']);
  push(['前向き検討者数（' + positive + '）', countIf_(I, positive), '', '', '', '']);
  push(['追加情報希望者数（' + needInfo + '）', countIf_(I, needInfo), '', '', '', '']);
  push(['選考希望なしの人数（' + noApply + '）', countIf_(I, noApply), '', '', '', '']);
  push(['', '', '', '', '', '']);

  push(['2. 参加経路 × 選考意向 クロス集計', '', '', '', '', '']);
  push(['参加経路', '回答数', '選考希望', '前向き検討', '追加情報希望', '希望なし']);
  [routeAgent, routeDirect, routeUnknown].forEach(function (routeLabel) {
    push([
      routeLabel,
      countIf_(R, routeLabel),
      countIfs2_(R, routeLabel, I, apply),
      countIfs2_(R, routeLabel, I, positive),
      countIfs2_(R, routeLabel, I, needInfo),
      countIfs2_(R, routeLabel, I, noApply)
    ]);
  });
  push([
    '合計',
    countAllFormula_(),
    countIf_(I, apply),
    countIf_(I, positive),
    countIf_(I, needInfo),
    countIf_(I, noApply)
  ]);
  push(['', '', '', '', '', '']);

  push(['3. 選考希望率（分母＝各経路のアンケート回答者数）', '', '', '', '', '']);
  push(['参加経路', 'アンケート回答数', '選考希望者数', '選考希望率', '', '']);
  [routeAgent, routeDirect].forEach(function (routeLabel) {
    push([
      routeLabel,
      countIf_(R, routeLabel),
      countIfs2_(R, routeLabel, I, apply),
      '=IFERROR(COUNTIFS(' + respCol_(R) + ',"' + routeLabel + '",' + respCol_(I) + ',"' + apply + '")/COUNTIF(' + respCol_(R) + ',"' + routeLabel + '"),"-")',
      '', ''
    ]);
  });
  push([
    '全体',
    countAllFormula_(),
    countIf_(I, apply),
    '=IFERROR(COUNTIF(' + respCol_(I) + ',"' + apply + '")/COUNTA(' + respCol_('responseId') + '),"-")',
    '', ''
  ]);
  push(['※ この選考希望率はアンケート回答者を母数とした指標であり、セミナー参加者全体の選考希望率とは異なります。', '', '', '', '', '']);
  push(['', '', '', '', '', '']);

  push(['4. 利用スカウト媒体の内訳（自社スカウト経由）', '', '', '', '', '']);
  push(['媒体', '回答数', 'うち選考希望', '', '', '']);
  CHOICES.media.forEach(function (m) {
    push([
      m.label,
      countIf_(M, m.label),
      countIfs2_(M, m.label, I, apply),
      '', '', ''
    ]);
  });

  sheet.getRange(1, 1, rows.length, 6).setValues(rows);

  // --- 書式 ---
  sheet.setColumnWidth(1, 300);
  for (var c = 2; c <= 6; c++) sheet.setColumnWidth(c, 120);
  sheet.getRange('A1').setFontSize(14).setFontWeight('bold');
  sheet.getRange('A3').setFontColor('#8a6d3b').setWrap(true);
  ['A5', 'A16', 'A23', 'A30'].forEach(function (a1) {
    sheet.getRange(a1).setFontWeight('bold').setFontSize(12).setFontColor('#1f4e79');
  });
  ['A6:B6', 'A17:F17', 'A24:D24', 'A31:C31'].forEach(function (a1) {
    sheet.getRange(a1).setFontWeight('bold').setBackground('#f0ece4');
  });
  sheet.getRange('D25:D27').setNumberFormat('0.0%');
  sheet.getRange('A28').setFontColor('#8a6d3b').setWrap(true);
  sheet.setFrozenRows(0);

  protectSheetWithWarning_(sheet, '数式による自動集計シート（編集非推奨）');

  return sheet;
}

/**
 * 選考希望者一覧の構築。
 * データを複製せず QUERY 関数で回答一覧を参照する（二重管理を避ける）。
 */
function setupShortlistSheet_(ss) {
  var sheet = ensureSheet_(ss, SHEET.SHORTLIST);
  sheet.clear();
  sheet.clearFormats();

  var applyLabel = labelOf_('intent', 'APPLY');
  var headers = ['回答日時', '参加経路', 'スカウト媒体', '候補者氏名', 'エージェント会社', '担当エージェント', 'メールアドレス', '質問事項', '対応ステータス'];
  var selectCols = ['submittedAt', 'routeLabel', 'mediaLabel', 'candidateName', 'agentCompany', 'agentPerson', 'email', 'questions', 'opStatus']
    .map(function (k) { return columnLetter_(k); });

  var lastCol = numberToColumnLetter_(RESPONSE_COLUMNS.length);
  var query = '=IFERROR(QUERY(' + "'" + SHEET.RESPONSES + "'!A2:" + lastCol + ', "select ' + selectCols.join(',') +
    " where " + columnLetter_('intentLabel') + " = '" + applyLabel + "' order by " + columnLetter_('submittedAt') + ' desc", 0), "（選考希望の回答はまだありません）")';

  sheet.getRange('A1').setValue('選考希望者一覧（' + applyLabel + 'と回答した方を自動抽出／回答一覧を参照）');
  sheet.getRange('A1').setFontSize(14).setFontWeight('bold');
  sheet.getRange('A2').setValue('※ 本シートは回答一覧を参照する数式です。値の直接編集はできません。対応ステータス等の更新は「' + SHEET.RESPONSES + '」シートで行ってください。');
  sheet.getRange('A2').setFontColor('#8a6d3b');
  sheet.getRange(3, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground('#f0ece4');
  sheet.getRange('A4').setFormula(query);
  sheet.setFrozenRows(3);

  var widths = [150, 120, 150, 130, 180, 150, 200, 320, 130];
  widths.forEach(function (w, i) { sheet.setColumnWidth(i + 1, w); });
  sheet.getRange(4, 1, Math.max(sheet.getMaxRows() - 3, 1), 1).setNumberFormat('yyyy/mm/dd hh:mm:ss');

  protectSheetWithWarning_(sheet, '回答一覧を参照する自動抽出シート（編集非推奨）');

  return sheet;
}

/**
 * シートに警告のみの保護を設定する。
 * 再初期化時に保護が重複登録されないよう、既存の保護を取り除いてから付け直す。
 * @param {!Sheet} sheet
 * @param {string} description
 */
function protectSheetWithWarning_(sheet, description) {
  try {
    sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (p) {
      if (p.getDescription() === description) p.remove();
    });
  } catch (e) {
    // 保護の一覧取得に失敗しても初期化自体は継続する
  }
  sheet.protect().setDescription(description).setWarningOnly(true);
}

/** 二重送信防止用トークンシート（非表示） */
function setupTokenSheet_(ss) {
  var sheet = ensureSheet_(ss, SHEET.TOKENS);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 3).setValues([['送信トークン', '回答ID', '記録日時']]);
    sheet.setFrozenRows(1);
  }
  sheet.hideSheet();
  return sheet;
}

/** 初期状態の「シート1」が空なら削除する */
function removeDefaultSheet_(ss) {
  ['シート1', 'Sheet1'].forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (sheet && sheet.getLastRow() === 0 && ss.getSheets().length > 1) {
      ss.deleteSheet(sheet);
    }
  });
}

/**
 * 集計結果の整合性検証。
 * ダッシュボードの数式結果と、回答一覧を読み直して数え直した値を突き合わせる。
 * 運用者がエディタから実行し、ズレがあれば内容を報告する。
 *
 * @return {string} 検証結果
 */
function verifyDashboardIntegrity() {
  var ss = openSpreadsheet_();
  var responses = ss.getSheetByName(SHEET.RESPONSES);
  var dashboard = ss.getSheetByName(SHEET.DASHBOARD);
  if (!responses || !dashboard) {
    throw new Error('initializeSpreadsheet() を先に実行してください。');
  }
  var lastRow = responses.getLastRow();
  var rows = lastRow < 2 ? [] : responses.getRange(2, 1, lastRow - 1, RESPONSE_COLUMNS.length).getValues();
  var expected = computeStats_(rows);

  var checks = [
    { name: '総回答数', cell: 'B7', actual: dashboard.getRange('B7').getValue(), expected: expected.total },
    { name: 'エージェント経由', cell: 'B8', actual: dashboard.getRange('B8').getValue(), expected: expected.byRoute['エージェント経由'] },
    { name: '自社スカウト経由', cell: 'B9', actual: dashboard.getRange('B9').getValue(), expected: expected.byRoute['自社スカウト経由'] },
    { name: '経路不明', cell: 'B10', actual: dashboard.getRange('B10').getValue(), expected: expected.byRoute['経路不明'] },
    { name: '選考希望者数', cell: 'B11', actual: dashboard.getRange('B11').getValue(), expected: expected.byIntent['ぜひ選考に進みたい'] },
    { name: '前向き検討者数', cell: 'B12', actual: dashboard.getRange('B12').getValue(), expected: expected.byIntent['前向きに検討したい'] },
    { name: '追加情報希望者数', cell: 'B13', actual: dashboard.getRange('B13').getValue(), expected: expected.byIntent['追加情報を確認してから判断したい'] },
    { name: '選考希望なし', cell: 'B14', actual: dashboard.getRange('B14').getValue(), expected: expected.byIntent['現時点では選考を希望しない'] }
  ];

  var ng = checks.filter(function (c) { return Number(c.actual) !== Number(c.expected); });
  var lines = ['--- 集計整合性チェック（回答 ' + expected.total + ' 件） ---'];
  checks.forEach(function (c) {
    lines.push((Number(c.actual) === Number(c.expected) ? '[OK] ' : '[NG] ') + c.name + ' ' + c.cell +
      ': 数式=' + c.actual + ' / 再計算=' + c.expected);
  });
  lines.push(ng.length === 0 ? '=> すべて一致しました。' : '=> ' + ng.length + ' 件の不一致があります。ダッシュボードを再初期化してください。');
  var text = lines.join('\n');
  Logger.log(text);
  return text;
}

/**
 * 回答行から集計値を算出する純粋関数（整合性チェック・テストで使用）。
 * @param {!Array<!Array<*>>} rows 回答一覧のデータ行
 * @return {!Object}
 */
function computeStats_(rows) {
  var keys = RESPONSE_COLUMNS.map(function (c) { return c.key; });
  var idxId = keys.indexOf('responseId');
  var idxRoute = keys.indexOf('routeLabel');
  var idxIntent = keys.indexOf('intentLabel');
  var idxMedia = keys.indexOf('mediaLabel');

  var stats = { total: 0, byRoute: {}, byIntent: {}, byMedia: {}, cross: {} };
  CHOICES.route.forEach(function (r) {
    stats.byRoute[r.label] = 0;
    stats.cross[r.label] = {};
    CHOICES.intent.forEach(function (i) { stats.cross[r.label][i.label] = 0; });
  });
  CHOICES.intent.forEach(function (i) { stats.byIntent[i.label] = 0; });
  CHOICES.media.forEach(function (m) { stats.byMedia[m.label] = 0; });

  rows.forEach(function (row) {
    if (!row[idxId] && row[idxId] !== 0) return; // 空行は数えない
    stats.total++;
    var route = String(row[idxRoute] || '');
    var intent = String(row[idxIntent] || '');
    var media = String(row[idxMedia] || '');
    if (stats.byRoute[route] !== undefined) stats.byRoute[route]++;
    if (stats.byIntent[intent] !== undefined) stats.byIntent[intent]++;
    if (stats.byMedia[media] !== undefined) stats.byMedia[media]++;
    if (stats.cross[route] && stats.cross[route][intent] !== undefined) stats.cross[route][intent]++;
  });
  return stats;
}
