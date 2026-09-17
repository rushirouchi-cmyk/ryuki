/**
 * WebApp.gs
 * Web アプリのエントリポイント。
 *
 * 公開 API は submitSurvey(payload) の 1 本のみ。
 * 回答の読み出し API は提供しないため、URL を知っていても
 * 他人の回答データを取得することはできない。
 */

/**
 * GET リクエスト（アンケート画面の配信）。
 * 必須設定が未完了のときはアンケートを出さず、設定手順を表示する。
 */
function doGet() {
  var check = validateConfig_();

  if (!check.ok) {
    var errTemplate = HtmlService.createTemplateFromFile('setup-error');
    errTemplate.missing = check.missing;
    return errTemplate.evaluate()
      .setTitle('アンケート準備中')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }

  // スプレッドシートの準備状況も起動時に確認する
  var sheetStatus = checkSheetsReady_();
  if (!sheetStatus.ok) {
    var errTemplate2 = HtmlService.createTemplateFromFile('setup-error');
    errTemplate2.missing = sheetStatus.missing;
    return errTemplate2.evaluate()
      .setTitle('アンケート準備中')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }

  var template = HtmlService.createTemplateFromFile('index');
  template.boot = buildBootstrap_(check.config);
  return template.evaluate()
    .setTitle('旭化成ホームズ WEBセミナー アンケート')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/** HTML パーシャルの読み込み（CSS / JS の分割用） */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * 保存先シートが初期化済みか確認する。
 * @return {{ok: boolean, missing: !Array<!Object>}}
 */
function checkSheetsReady_() {
  try {
    var ss = openSpreadsheet_();
    var required = [SHEET.RESPONSES, SHEET.TOKENS];
    var lacking = required.filter(function (name) { return !ss.getSheetByName(name); });
    if (lacking.length) {
      return {
        ok: false,
        missing: [{
          key: 'SPREADSHEET_INIT',
          label: 'スプレッドシートの初期化',
          reason: '必要なシート（' + lacking.join(' / ') + '）がありません',
          hint: 'Apps Script エディタで initializeSpreadsheet() を 1 回実行してください。'
        }]
      };
    }
    return { ok: true, missing: [] };
  } catch (e) {
    return {
      ok: false,
      missing: [{
        key: 'SPREADSHEET_ID',
        label: '保存先スプレッドシート',
        reason: e.message,
        hint: 'スクリプトプロパティ SPREADSHEET_ID の値と、実行ユーザーの編集権限を確認してください。'
      }]
    };
  }
}

/**
 * フロントエンドへ渡す初期データ。
 * 選択肢とテキストのみを渡し、スプレッドシート ID や認証情報は含めない。
 * @param {!Object} config
 * @return {!Object}
 */
function buildBootstrap_(config) {
  return {
    seminarName: config.SEMINAR_NAME,
    seminarDate: config.SEMINAR_DATE,
    privacyPolicyUrl: config.PRIVACY_POLICY_URL,
    retentionMonths: config.DATA_RETENTION_MONTHS,
    contactWindow: config.CONTACT_WINDOW,
    contactEmail: config.CONTACT_EMAIL,
    choices: {
      route: CHOICES.route.map(function (c) { return { code: c.code, label: c.screenLabel || c.label }; }),
      satisfaction: CHOICES.satisfaction.map(pickCodeLabel_),
      intent: CHOICES.intent.map(pickCodeLabel_),
      media: CHOICES.media.map(pickCodeLabel_)
    },
    maxLen: MAX_LEN
  };
}

function pickCodeLabel_(c) {
  return { code: c.code, label: c.label };
}

/**
 * 回答送信 API（クライアントから google.script.run で呼ばれる唯一の書き込み口）。
 *
 * @param {!Object} payload
 * @return {{ok: boolean, responseId: (string|undefined), duplicated: (boolean|undefined),
 *           completion: (Object|undefined), errors: (Array|undefined), message: (string|undefined),
 *           retryable: (boolean|undefined)}}
 */
function submitSurvey(payload) {
  try {
    var check = validateConfig_();
    if (!check.ok) {
      return {
        ok: false,
        message: 'アンケートの受付設定が完了していません。お手数ですが、しばらく経ってから再度お試しください。',
        retryable: false
      };
    }

    var validated = validateSubmission_(payload);
    if (!validated.ok) {
      return { ok: false, errors: validated.errors, message: 'ご入力内容をご確認ください。', retryable: false };
    }

    var record = validated.record;
    var saved = saveResponse_(record);
    var completion = resolveCompletion_(record);

    // ログには個人情報（氏名・メール・電話・自由記述）を出力しない
    Logger.log('[submit] id=' + saved.responseId + ' route=' + record.route +
      ' intent=' + record.intent + ' media=' + (record.media || '-') +
      ' contactWish=' + record.contactWish + ' duplicated=' + saved.duplicated);

    return {
      ok: true,
      responseId: saved.responseId,
      duplicated: saved.duplicated,
      completion: completion
    };

  } catch (e) {
    var message = e && e.message ? String(e.message) : '';
    if (message === 'LOCK_TIMEOUT') {
      Logger.log('[submit] lock timeout');
      return {
        ok: false,
        message: '現在アクセスが集中しています。恐れ入りますが、30秒ほど経ってから「再送信」をお試しください。',
        retryable: true
      };
    }
    if (e && e.name === 'ConfigError') {
      Logger.log('[submit] config error: ' + message);
      return {
        ok: false,
        message: 'アンケートの受付設定に問題があるため保存できませんでした。お手数ですが運営までご連絡ください。',
        retryable: false
      };
    }
    Logger.log('[submit] unexpected error: ' + message);
    return {
      ok: false,
      message: '送信中にエラーが発生しました。ご回答内容は保持されていますので、「再送信」をお試しください。',
      retryable: true
    };
  }
}
