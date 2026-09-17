/**
 * Validation.gs
 * サーバー側の入力検証・正規化・サニタイズ。
 *
 * 方針:
 *  - 選択式はすべて CHOICES のホワイトリスト照合。未知の値は保存しない。
 *  - 参加経路・選考意向に応じて「保存してよい項目」をサーバー側で決め直す。
 *    クライアントが送ってきた不要な項目（例: エージェント経由なのに連絡先）は破棄する。
 *  - スプレッドシートの数式インジェクションは書き込み直前に無効化する。
 */

/** メールアドレス形式チェック（実用的な範囲で厳しめに） */
function isValidEmail_(value) {
  var s = String(value || '').trim();
  if (!s || s.length > MAX_LEN.email) return false;
  if (/[\s,;:<>()\[\]\\"]/.test(s)) return false;
  if (/\.\./.test(s)) return false;
  return /^[A-Za-z0-9!#$%&'*+\/=?^_`{|}~.-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/.test(s);
}

/** 電話番号形式チェック（任意項目。入力された場合のみ検証） */
function isValidPhone_(value) {
  var s = String(value || '').trim();
  if (!s) return true;
  if (s.length > MAX_LEN.phone) return false;
  if (!/^[0-9+\-()\s\u3000]+$/.test(s)) return false;
  var digits = s.replace(/[^0-9]/g, '');
  return digits.length >= 9 && digits.length <= 15;
}

/**
 * 文字列の正規化。前後空白除去・制御文字除去・長さ切り詰め。
 * @param {*} value
 * @param {number} maxLen
 * @return {string}
 */
function normalizeText_(value, maxLen) {
  if (value === null || value === undefined) return '';
  var s = String(value);
  // 制御文字（改行は保持）を除去
  s = s.replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F]/g, '');
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
  return s;
}

/**
 * スプレッドシートの数式インジェクション対策。
 * = + - @ などで始まる値はセル上で数式として解釈され得るため、
 * 先頭にアポストロフィを付けて必ず文字列として保存する。
 * @param {*} value
 * @return {*}
 */
function sanitizeForSheet_(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  var s = String(value);
  if (s === '') return '';
  if (/^[=+\-@]/.test(s)) return "'" + s;
  return s;
}

/** 真偽値の厳密解釈（"true" 等の文字列も受ける） */
function toBool_(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

/**
 * 送信ペイロードを検証・正規化する。
 *
 * @param {!Object} payload クライアントから受け取った生データ
 * @return {{ok: boolean, errors: !Array<{field: string, message: string}>, record: ?Object}}
 */
function validateSubmission_(payload) {
  var errors = [];
  var p = (payload && typeof payload === 'object') ? payload : {};

  function fail(field, message) { errors.push({ field: field, message: message }); }

  // --- 二重送信防止トークン ---
  // 切り詰め前の生の値で判定する（長すぎる値を切って通してしまわないため）
  var clientToken = normalizeText_(p.clientToken, 0);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(clientToken) || clientToken.length > MAX_LEN.clientToken) {
    fail('clientToken', '送信トークンが不正です。画面を再読み込みしてからもう一度お試しください。');
  }

  // --- 画面1: 参加経路（必須） ---
  var routeLabel = labelOf_('route', p.route);
  if (!routeLabel) fail('route', 'ご案内元の選択が不正です。選択肢から選び直してください。');

  // --- 画面2: 共通アンケート ---
  var satisfactionLabel = labelOf_('satisfaction', p.satisfaction);
  if (!satisfactionLabel) fail('satisfaction', 'セミナーのご感想を選択してください。');

  var intentLabel = labelOf_('intent', p.intent);
  if (!intentLabel) fail('intent', '選考に関するご意向を選択してください。');

  if (p.questions && String(p.questions).length > MAX_LEN.questions) {
    fail('questions', 'ご質問は' + MAX_LEN.questions + '文字以内でご入力ください。');
  }
  var questions = normalizeText_(p.questions, MAX_LEN.questions);

  // 経路・意向が確定していない場合、以降の分岐検証は無意味なので打ち切る
  if (errors.length) return { ok: false, errors: errors, record: null };

  var route = p.route;
  var intent = p.intent;
  var noApply = (intent === 'NO_APPLY');

  var record = {
    clientToken: clientToken,
    route: route,
    routeLabel: routeLabel,
    satisfaction: p.satisfaction,
    satisfactionLabel: satisfactionLabel,
    intent: intent,
    intentLabel: intentLabel,
    questions: questions,
    media: '',
    mediaLabel: '',
    agentCompany: '',
    agentPerson: '',
    candidateName: '',
    email: '',
    phone: '',
    contactWish: false,
    contactWishLabel: LABEL_CONTACT_WISH.na,
    consent: false,
    consentLabel: LABEL_CONSENT.no,
    supplement: ''
  };

  var agent = (p.agent && typeof p.agent === 'object') ? p.agent : {};
  var direct = (p.direct && typeof p.direct === 'object') ? p.direct : {};
  var other = (p.other && typeof p.other === 'object') ? p.other : {};

  if (route === 'AGENT') {
    // --- 画面3-A: エージェント経由 ---
    // 企業からエージェントを介さず直接連絡しない設計のため、連絡先は受け取らない。
    record.agentCompany = normalizeText_(agent.company, MAX_LEN.agentCompany);
    record.agentPerson = normalizeText_(agent.person, MAX_LEN.agentPerson);
    record.candidateName = normalizeText_(agent.candidateName, MAX_LEN.candidateName);
    record.contactWishLabel = LABEL_CONTACT_WISH.na;

  } else if (route === 'DIRECT') {
    // --- 画面3-B: 自社スカウト経由 ---
    var mediaLabel = labelOf_('media', direct.media);
    if (!mediaLabel) {
      fail('direct.media', 'ご案内を受け取った媒体を選択してください。');
    } else {
      record.media = direct.media;
      record.mediaLabel = mediaLabel;
      if (direct.media === 'OTHER') {
        record.supplement = normalizeText_(direct.mediaOther, MAX_LEN.supplement);
      }
    }
    applyContactBlock_(record, direct, noApply, 'direct', fail);

  } else if (route === 'UNKNOWN') {
    // --- 画面3-C: その他・不明 ---
    // 経路不明を自社スカウト経由として扱わない（媒体列は空のまま）。
    record.supplement = normalizeText_(other.source, MAX_LEN.supplement);
    applyContactBlock_(record, other, noApply, 'other', fail);
  }

  if (errors.length) return { ok: false, errors: errors, record: null };
  return { ok: true, errors: [], record: record };
}

/**
 * 連絡希望ブロック（氏名・メール・電話・同意）の検証と正規化。
 * 選考希望なし（NO_APPLY）の場合は連絡希望自体を受け付けず、
 * クライアントが値を送ってきても保存しない。
 *
 * @param {!Object} record 書き込み先レコード
 * @param {!Object} src クライアント入力
 * @param {boolean} noApply 選考希望なしか
 * @param {string} prefix エラーフィールド名の接頭辞
 * @param {function(string,string)} fail エラー登録関数
 */
function applyContactBlock_(record, src, noApply, prefix, fail) {
  if (noApply) {
    record.contactWish = false;
    record.contactWishLabel = LABEL_CONTACT_WISH.na;
    record.consent = false;
    record.consentLabel = LABEL_CONSENT.no;
    return; // 氏名・連絡先は保存しない
  }

  var wish = toBool_(src.wantsContact);
  record.contactWish = wish;
  record.contactWishLabel = wish ? LABEL_CONTACT_WISH.yes : LABEL_CONTACT_WISH.no;

  if (!wish) {
    // 希望しない場合は連絡先を保存しない（不要な個人情報を取得しない）
    record.consent = false;
    record.consentLabel = LABEL_CONSENT.no;
    return;
  }

  var name = normalizeText_(src.name, MAX_LEN.candidateName);
  var email = normalizeText_(src.email, MAX_LEN.email);
  var phone = normalizeText_(src.phone, MAX_LEN.phone);

  if (!name) fail(prefix + '.name', 'ご案内をお送りするため、お名前をご入力ください。');
  if (!email) {
    fail(prefix + '.email', 'ご案内をお送りするため、メールアドレスをご入力ください。');
  } else if (!isValidEmail_(email)) {
    fail(prefix + '.email', 'メールアドレスの形式をご確認ください。');
  }
  if (!isValidPhone_(phone)) fail(prefix + '.phone', '電話番号の形式をご確認ください。');
  if (!toBool_(src.consent)) {
    fail(prefix + '.consent', '個人情報の利用目的にご同意いただける場合のみ、ご連絡先をお預かりできます。');
  }

  record.candidateName = name;
  record.email = email;
  record.phone = phone;
  record.consent = toBool_(src.consent);
  record.consentLabel = record.consent ? LABEL_CONSENT.yes : LABEL_CONSENT.no;
}

/**
 * 回答完了画面の出し分けを決定する。
 * 「連絡が届くと誤認させる文章」を出さないため、連絡先の有無で分岐する。
 *
 * @param {!Object} record 正規化済みレコード
 * @return {{pattern: string, title: string, lines: !Array<string>}}
 */
function resolveCompletion_(record) {
  var thanks = 'ご回答ありがとうございました。';

  // パターン④: 選考希望なし
  if (record.intent === 'NO_APPLY') {
    return {
      pattern: '④選考希望なし',
      title: thanks,
      lines: [
        '本日のセミナーが、今後のキャリアを考える際の参考になれば幸いです。',
        '今後とも旭化成ホームズをよろしくお願いいたします。'
      ]
    };
  }

  // パターン①: エージェント経由 × 選考希望
  if (record.intent === 'APPLY' && record.route === 'AGENT') {
    return {
      pattern: '①エージェント経由x選考希望',
      title: thanks,
      lines: [
        '選考をご希望いただきありがとうございます。',
        '今後の選考については、ご紹介元のエージェントを通じてご案内いたします。',
        'ご紹介元が特定できない場合は、お手数ですが担当エージェントへ選考希望の旨をお伝えください。'
      ]
    };
  }

  // パターン②: 直接スカウト × 選考希望
  if (record.intent === 'APPLY' && record.route === 'DIRECT') {
    var lines2 = ['選考をご希望いただきありがとうございます。'];
    if (record.contactWish && record.email) {
      lines2.push('ご登録いただいたご連絡先に、採用担当より今後の選考についてご案内いたします。');
    } else {
      lines2.push('今回はご連絡先のご登録がないため、こちらから個別のご連絡ができません。');
      lines2.push('お手数ですが、スカウトを受け取ったメッセージから選考希望の旨をご連絡ください。');
    }
    return { pattern: '②直接スカウトx選考希望', title: thanks, lines: lines2 };
  }

  // パターン⑤（本仕様への追加）: 経路不明 × 選考希望
  if (record.intent === 'APPLY' && record.route === 'UNKNOWN') {
    var lines5 = ['選考をご希望いただきありがとうございます。'];
    if (record.contactWish && record.email) {
      lines5.push('ご登録いただいたご連絡先をもとに、適切な窓口よりご案内いたします。');
      lines5.push('人材紹介エージェント経由でご参加の場合は、ご紹介元のエージェントを通じたご案内となります。');
    } else {
      lines5.push('今回はご連絡先のご登録がないため、こちらから個別のご連絡ができません。');
      lines5.push('お手数ですが、ご案内を受け取った媒体、または人材紹介エージェント経由の場合はご紹介元のエージェントへ選考希望の旨をお伝えください。');
    }
    return { pattern: '⑤経路不明x選考希望', title: thanks, lines: lines5 };
  }

  // パターン③: 前向き検討・追加情報希望
  var lines3;
  if (record.route === 'AGENT') {
    lines3 = [
      'いただいたご質問やご意向は、ご紹介元のエージェントを通じてご案内する際の参考とさせていただきます。',
      'お急ぎの場合は、担当エージェントへ直接ご質問をお伝えください。'
    ];
  } else if (record.contactWish && record.email) {
    lines3 = ['いただいたご質問やご意向を確認し、連絡をご希望された方には適切な窓口からご案内いたします。'];
  } else {
    lines3 = [
      'いただいたご質問やご意向は、今後のご案内の参考とさせていただきます。',
      '今回はご連絡先のご登録がないため、こちらから個別のご回答はお送りできません。'
    ];
  }
  return { pattern: '③追加情報希望', title: thanks, lines: lines3 };
}
