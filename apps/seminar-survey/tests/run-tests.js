'use strict';
/**
 * run-tests.js
 * サーバー側ロジック（Apps Script 部分）の自動テスト。
 *
 *   node tests/run-tests.js
 *
 * GAS のサービスはモックで再現し、集計ダッシュボードの数式は
 * ミニ数式エンジンで実際に評価して値を突き合わせる。
 * 結果は標準出力と tests/latest-report.md に出力する。
 */

const fs = require('fs');
const path = require('path');
const { loadApp } = require('./harness/loader');

const SSID = 'test-spreadsheet-id-0001';
const VALID_PROPS = {
  SPREADSHEET_ID: SSID,
  PRIVACY_POLICY_URL: 'https://example.com/privacy',
  DATA_RETENTION_MONTHS: '12',
  CONTACT_WINDOW: '旭化成ホームズ株式会社 人事部 中途採用担当',
  CONTACT_EMAIL: 'seminar-survey@example.com'
};

/* =========================================================================
   テストランナー
   ========================================================================= */
const results = [];
let currentSection = '';

function section(name) {
  currentSection = name;
  console.log('\n=== ' + name + ' ===');
}

function test(name, fn) {
  try {
    const note = fn();
    results.push({ section: currentSection, name, ok: true, note: note || '' });
    console.log('  [PASS] ' + name + (note ? ' — ' + note : ''));
  } catch (e) {
    results.push({ section: currentSection, name, ok: false, note: e.message });
    console.log('  [FAIL] ' + name + ' — ' + e.message);
    if (process.env.VERBOSE) console.log(e.stack);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error((message || 'value mismatch') + ' / expected=' + JSON.stringify(expected) + ' actual=' + JSON.stringify(actual));
  }
}

/** VM 間で Date の intrinsic が異なるため instanceof を使わず判定する */
function isDate(v) {
  return Object.prototype.toString.call(v) === '[object Date]';
}

function assertDeepEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error((message || 'deep mismatch') + '\n  expected=' + b + '\n  actual  =' + a);
}

/* =========================================================================
   ヘルパー
   ========================================================================= */
let tokenSeq = 0;
function token(label) {
  tokenSeq++;
  return ('TESTTOKEN' + label + 'xxxxxxxxxxxxxxxxxxxxxxxx').replace(/[^A-Za-z0-9_-]/g, 'x').slice(0, 32) + String(tokenSeq).padStart(4, '0');
}

function bootApp(props) {
  const app = loadApp({ properties: Object.assign({}, VALID_PROPS, props || {}), spreadsheetId: SSID });
  return app;
}

function bootInitialized(props) {
  const app = bootApp(props);
  app.ctx.initializeSpreadsheet();
  app.ss = app.env.store.spreadsheets.get(SSID);
  app.responses = app.ss.getSheetByName('回答一覧');
  app.dashboard = app.ss.getSheetByName('集計ダッシュボード');
  app.shortlist = app.ss.getSheetByName('選考希望者一覧');
  app.tokens = app.ss.getSheetByName('_送信トークン');
  return app;
}

/** 回答一覧のヘッダー名 -> 値 のオブジェクトで 1 行を取得する */
function rowById(app, responseId) {
  const sheet = app.responses;
  const lastRow = sheet.getLastRow();
  const headers = sheet.getRange(1, 1, 1, 19).getValues()[0];
  for (let r = 2; r <= lastRow; r++) {
    const values = sheet.getRange(r, 1, 1, 19).getValues()[0];
    if (String(values[0]) === responseId) {
      const obj = {};
      headers.forEach((h, i) => { obj[h] = values[i]; });
      obj.__row = r;
      return obj;
    }
  }
  throw new Error('回答が見つかりません: ' + responseId);
}

function rowCount(app) {
  return Math.max(0, app.responses.getLastRow() - 1);
}

/* =========================================================================
   A. 設定・初期化
   ========================================================================= */
section('A. 設定・初期化');

test('A-1 設定が未完了なら doGet はアンケートを表示せず設定案内を返す', () => {
  const app = loadApp({ properties: {}, spreadsheetId: SSID });
  const out = app.ctx.doGet();
  assertEqual(out.__file, 'setup-error', '設定エラー画面が返るべき');
  const missingKeys = app.ctx.validateConfig_().missing.map((m) => m.key);
  assertDeepEqual(missingKeys.sort(),
    ['CONTACT_EMAIL', 'CONTACT_WINDOW', 'DATA_RETENTION_MONTHS', 'PRIVACY_POLICY_URL', 'SPREADSHEET_ID'],
    '必須 5 項目が未設定として検出されるべき');
  return '未設定 5 項目を検出';
});

test('A-2 プライバシーポリシー URL / 保存期間が不正な値なら公開させない', () => {
  const app = loadApp({
    properties: Object.assign({}, VALID_PROPS, { PRIVACY_POLICY_URL: 'http://example.com/p', DATA_RETENTION_MONTHS: 'あとで' }),
    spreadsheetId: SSID
  });
  const check = app.ctx.validateConfig_();
  assert(!check.ok, '不正値は未完了として扱うべき');
  const keys = check.missing.map((m) => m.key).sort();
  assertDeepEqual(keys, ['DATA_RETENTION_MONTHS', 'PRIVACY_POLICY_URL']);
  assertEqual(app.ctx.doGet().__file, 'setup-error');
  return 'https 以外の URL と数値でない保存期間を拒否';
});

test('A-3 スプレッドシート未初期化のまま公開すると初期化を促す', () => {
  const app = bootApp();
  const out = app.ctx.doGet();
  assertEqual(out.__file, 'setup-error', '初期化前は設定案内を表示すべき');
  return '必要シートの不足を検出';
});

test('A-4 initializeSpreadsheet が 3 シート＋非表示シートを作成する', () => {
  const app = bootInitialized();
  const names = app.ss.getSheets().map((s) => s.getName());
  ['回答一覧', '集計ダッシュボード', '選考希望者一覧', '_送信トークン'].forEach((n) => {
    assert(names.indexOf(n) >= 0, 'シートがない: ' + n);
  });
  assertEqual(app.tokens.isSheetHidden(), true, '送信トークンシートは非表示にすべき');
  assertEqual(app.ss.getSpreadsheetTimeZone(), 'Asia/Tokyo', 'タイムゾーンは日本時間にすべき');
  return 'シート ' + names.length + ' 件／TZ=Asia/Tokyo';
});

test('A-5 回答一覧の列構成が仕様どおり（A〜N 自動保存、O〜R 手動運用、S 拡張）', () => {
  const app = bootInitialized();
  const headers = app.responses.getRange(1, 1, 1, 19).getValues()[0];
  assertDeepEqual(headers, [
    '回答ID', '回答日時', '参加経路', '利用スカウト媒体', 'セミナー満足度', '選考意向', '質問・不明点',
    'エージェント会社名', '担当エージェント名', '候補者氏名', 'メールアドレス', '電話番号',
    '追加案内希望', '個人情報利用同意',
    '対応ステータス', '対応担当者', '最終対応日', '対応メモ',
    '補足（媒体その他・認知経路）'
  ]);
  const rule = app.responses.getRange(2, 15, 1, 1).getDataValidation();
  assert(rule && rule.values.indexOf('未対応') >= 0, '対応ステータスにプルダウンを設定すべき');
  return '19 列（A〜S）／O 列プルダウン ' + rule.values.length + ' 候補';
});

test('A-6 initializeSpreadsheet を再実行しても既存の回答を消さない（冪等）', () => {
  const app = bootInitialized();
  const res = app.ctx.submitSurvey({
    clientToken: token('idem'), route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE',
    questions: '', agent: { company: 'テスト株式会社', person: '', candidateName: '' }
  });
  assert(res.ok, '事前の送信が失敗');
  assertEqual(rowCount(app), 1);
  app.ctx.initializeSpreadsheet();
  assertEqual(rowCount(app), 1, '再初期化で回答が消えてはいけない');
  const row = rowById(app, res.responseId);
  assertEqual(row['エージェント会社名'], 'テスト株式会社');
  return '再実行後も回答 1 件を保持';
});

test('A-7 シートの行数上限に達しても保存できる（行を自動拡張する）', () => {
  const appCap = bootInitialized();
  // 新規スプレッドシートの既定行数に相当する上限を小さくして再現する
  appCap.responses.maxRows = 3;
  for (let i = 0; i < 5; i++) {
    const res = appCap.ctx.submitSurvey({
      clientToken: 'CAPACITY' + String(i).padStart(4, '0') + 'xxxxxxxxxxxx',
      route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE', questions: '', agent: {}
    });
    assert(res.ok, (i + 1) + ' 件目の保存に失敗: ' + JSON.stringify(res));
  }
  assertEqual(rowCount(appCap), 5, '5 件すべて保存されるべき');
  assert(appCap.responses.getMaxRows() >= 6, '行数が拡張されていない: ' + appCap.responses.getMaxRows());
  return '上限 3 行から 5 件を保存（自動拡張）';
});

test('A-8 再初期化してもシート保護が重複登録されない', () => {
  const appProt = bootInitialized();
  const before = appProt.dashboard.getProtections().length;
  appProt.ctx.initializeSpreadsheet();
  appProt.ctx.initializeSpreadsheet();
  assertEqual(appProt.dashboard.getProtections().length, before, 'ダッシュボードの保護が増えている');
  assertEqual(appProt.shortlist.getProtections().length, 1, '選考希望者一覧の保護が増えている');
  return '3 回初期化しても保護は 1 件';
});

/* =========================================================================
   B. 回答シナリオ（実際の回答を想定したテストデータ）
   ========================================================================= */
section('B. 回答シナリオ（テストデータ 10 件）');

const app = bootInitialized();
const scenarios = [
  {
    id: 'S01', title: 'エージェント経由 × 選考希望',
    payload: {
      route: 'AGENT', satisfaction: 'VERY_USEFUL', intent: 'APPLY',
      questions: '集合住宅営業の1日の流れと、担当エリアの決まり方を知りたいです。',
      agent: { company: '株式会社キャリアブリッジ', person: '佐藤', candidateName: '田中 一郎' }
    },
    expect: {
      '参加経路': 'エージェント経由', '選考意向': 'ぜひ選考に進みたい',
      'エージェント会社名': '株式会社キャリアブリッジ', '担当エージェント名': '佐藤',
      '候補者氏名': '田中 一郎', 'メールアドレス': '', '電話番号': '',
      '追加案内希望': '—', '個人情報利用同意': '', '利用スカウト媒体': '', '対応ステータス': '未対応'
    },
    pattern: '①エージェント経由x選考希望'
  },
  {
    id: 'S02', title: 'エージェント経由 × 選考希望なし（連絡先を送っても保存しない）',
    payload: {
      route: 'AGENT', satisfaction: 'NEUTRAL', intent: 'NO_APPLY', questions: '',
      agent: { company: '', person: '', candidateName: '' },
      // 経路 AGENT では受け取らない項目をあえて送る（サーバー側で破棄されること）
      direct: { media: 'OPENWORK', wantsContact: true, name: '侵入 太郎', email: 'intruder@example.com', phone: '09011112222', consent: true }
    },
    expect: {
      '参加経路': 'エージェント経由', '選考意向': '現時点では選考を希望しない',
      '利用スカウト媒体': '', 'メールアドレス': '', '候補者氏名': '', '電話番号': '',
      '追加案内希望': '—', '個人情報利用同意': '', '対応ステータス': ''
    },
    pattern: '④選考希望なし'
  },
  {
    id: 'S03', title: 'OpenWork 経由 × 選考希望（連絡希望・同意あり）',
    payload: {
      route: 'DIRECT', satisfaction: 'VERY_USEFUL', intent: 'APPLY',
      questions: '評価制度と年収レンジについて詳しく知りたい。',
      direct: { media: 'OPENWORK', wantsContact: true, name: '鈴木 花子', email: 'hanako.suzuki@example.com', phone: '090-1234-5678', consent: true }
    },
    expect: {
      '参加経路': '自社スカウト経由', '利用スカウト媒体': 'OpenWork', '選考意向': 'ぜひ選考に進みたい',
      '候補者氏名': '鈴木 花子', 'メールアドレス': 'hanako.suzuki@example.com', '電話番号': '090-1234-5678',
      '追加案内希望': '希望する', '個人情報利用同意': '同意', 'エージェント会社名': '', '対応ステータス': '未対応'
    },
    pattern: '②直接スカウトx選考希望'
  },
  {
    id: 'S04', title: 'OpenWork 経由 × 追加情報希望（連絡希望・同意あり）',
    payload: {
      route: 'DIRECT', satisfaction: 'USEFUL', intent: 'NEED_INFO',
      questions: '転勤の有無と、育児との両立事例を知りたい。',
      direct: { media: 'OPENWORK', wantsContact: true, name: '高橋 健', email: 'ken.takahashi@example.com', phone: '', consent: true }
    },
    expect: {
      '参加経路': '自社スカウト経由', '利用スカウト媒体': 'OpenWork',
      '選考意向': '追加情報を確認してから判断したい',
      'メールアドレス': 'ken.takahashi@example.com', '追加案内希望': '希望する', '個人情報利用同意': '同意',
      '対応ステータス': ''
    },
    pattern: '③追加情報希望'
  },
  {
    id: 'S05', title: 'ビズリーチ経由 × 前向き検討（連絡希望しない）',
    payload: {
      route: 'DIRECT', satisfaction: 'USEFUL', intent: 'POSITIVE', questions: '',
      direct: { media: 'BIZREACH', wantsContact: false, name: '登録 しない', email: 'no@example.com', phone: '09099998888', consent: false }
    },
    expect: {
      '参加経路': '自社スカウト経由', '利用スカウト媒体': 'ビズリーチ', '選考意向': '前向きに検討したい',
      '候補者氏名': '', 'メールアドレス': '', '電話番号': '', '追加案内希望': '希望しない', '個人情報利用同意': ''
    },
    pattern: '③追加情報希望'
  },
  {
    id: 'S06', title: 'その他経由（経路不明）× 前向き検討・連絡希望しない',
    payload: {
      route: 'UNKNOWN', satisfaction: 'NEUTRAL', intent: 'POSITIVE', questions: '',
      other: { source: '転職サイトのメールマガジンで見かけました', wantsContact: false, name: '', email: '', phone: '', consent: false }
    },
    expect: {
      '参加経路': '経路不明', '利用スカウト媒体': '', '選考意向': '前向きに検討したい',
      '補足（媒体その他・認知経路）': '転職サイトのメールマガジンで見かけました',
      '追加案内希望': '希望しない', 'メールアドレス': ''
    },
    pattern: '③追加情報希望'
  },
  {
    id: 'S07', title: '経路不明 × 選考希望（連絡希望・同意あり）',
    payload: {
      route: 'UNKNOWN', satisfaction: 'VERY_USEFUL', intent: 'APPLY',
      questions: 'エージェント経由か直接応募かが分からないため確認したい。',
      other: { source: '知人からの紹介', wantsContact: true, name: '伊藤 誠', email: 'makoto.ito@example.com', phone: '', consent: true }
    },
    expect: {
      '参加経路': '経路不明', '利用スカウト媒体': '', '選考意向': 'ぜひ選考に進みたい',
      '候補者氏名': '伊藤 誠', 'メールアドレス': 'makoto.ito@example.com',
      '追加案内希望': '希望する', '個人情報利用同意': '同意', '対応ステータス': '未対応'
    },
    pattern: '⑤経路不明x選考希望'
  },
  {
    id: 'S08', title: 'エージェント経由 × 前向き検討（氏名・会社名すべて未入力）',
    payload: {
      route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE',
      questions: '個人情報は入力したくないのですが、話は聞いてみたいです。',
      agent: { company: '', person: '', candidateName: '' }
    },
    expect: {
      '参加経路': 'エージェント経由', '選考意向': '前向きに検討したい',
      'エージェント会社名': '', '担当エージェント名': '', '候補者氏名': '', '追加案内希望': '—'
    },
    pattern: '③追加情報希望'
  },
  {
    id: 'S09', title: 'リクルートダイレクトスカウト経由 × 選考希望なし',
    payload: {
      route: 'DIRECT', satisfaction: 'NOT_AS_EXPECTED', intent: 'NO_APPLY',
      questions: '想定していた職種と違いました。',
      direct: { media: 'RECRUIT_DIRECT', wantsContact: false, name: '', email: '', phone: '', consent: false }
    },
    expect: {
      '参加経路': '自社スカウト経由', '利用スカウト媒体': 'リクルートダイレクトスカウト',
      '選考意向': '現時点では選考を希望しない', '追加案内希望': '—', 'メールアドレス': ''
    },
    pattern: '④選考希望なし'
  },
  {
    id: 'S10', title: 'その他媒体（媒体名自由記述）× 追加情報希望・連絡希望',
    payload: {
      route: 'DIRECT', satisfaction: 'USEFUL', intent: 'NEED_INFO', questions: '',
      direct: {
        media: 'OTHER', mediaOther: 'Green（転職サイト）', wantsContact: true,
        name: '渡辺 三郎', email: 'saburo@example.co.jp', phone: '03-1234-5678', consent: true
      }
    },
    expect: {
      '参加経路': '自社スカウト経由', '利用スカウト媒体': 'その他',
      '補足（媒体その他・認知経路）': 'Green（転職サイト）',
      '選考意向': '追加情報を確認してから判断したい', 'メールアドレス': 'saburo@example.co.jp',
      '追加案内希望': '希望する', '個人情報利用同意': '同意'
    },
    pattern: '③追加情報希望'
  }
];

const submitted = {};

scenarios.forEach((sc) => {
  test(sc.id + ' ' + sc.title, () => {
    const payload = Object.assign({ clientToken: token(sc.id) }, sc.payload);
    const res = app.ctx.submitSurvey(payload);
    assert(res.ok, '送信が失敗: ' + JSON.stringify(res));
    assertEqual(res.duplicated, false, '新規保存であるべき');
    assert(/^AKH-SEM-\d{8}-[0-9A-F]{8}$/.test(res.responseId), '回答ID の形式が不正: ' + res.responseId);
    submitted[sc.id] = res;

    const row = rowById(app, res.responseId);
    Object.keys(sc.expect).forEach((header) => {
      assertEqual(String(row[header]), String(sc.expect[header]), sc.id + ' ' + header);
    });
    assertEqual(res.completion.pattern, sc.pattern, '完了画面パターン');
    assert(isDate(row['回答日時']), '回答日時が日時型で保存されていない');
    return '完了パターン ' + res.completion.pattern;
  });
});

test('B-11 回答日時が日本時間で記録される', () => {
  const res = submitted.S01;
  const row = rowById(app, res.responseId);
  const formatted = app.env.globals.Utilities.formatDate(row['回答日時'], 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  assert(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/.test(formatted), 'JST 整形に失敗: ' + formatted);
  assertEqual(app.responses.getRange(2, 2, 1, 1).getNumberFormat(), 'yyyy/mm/dd hh:mm:ss', '表示書式が日時でない');
  assertEqual(app.ss.getSpreadsheetTimeZone(), 'Asia/Tokyo');
  return 'JST 表示例 ' + formatted;
});

test('B-12 完了画面の文言が連絡先の有無で切り替わる（誤認防止）', () => {
  // 直接スカウト × 選考希望 かつ 連絡先なし
  const res = app.ctx.submitSurvey({
    clientToken: token('nocontact'), route: 'DIRECT', satisfaction: 'USEFUL', intent: 'APPLY', questions: '',
    direct: { media: 'OPENWORK', wantsContact: false, name: '', email: '', phone: '', consent: false }
  });
  assert(res.ok, JSON.stringify(res));
  assertEqual(res.completion.pattern, '②直接スカウトx選考希望');
  const text = res.completion.lines.join(' ');
  assert(text.indexOf('個別のご連絡ができません') >= 0, '連絡できない旨を明示すべき: ' + text);
  assert(text.indexOf('採用担当より今後の選考についてご案内') < 0, '連絡が届くと誤認させる文を出してはいけない');
  submitted.S11 = res;
  return '連絡先なし選考希望に案内予告を出さない';
});

/* =========================================================================
   C. バリデーション・不正入力
   ========================================================================= */
section('C. バリデーション・不正入力');

test('C-1 氏名未入力（連絡希望あり）は保存せずエラーを返す', () => {
  const before = rowCount(app);
  const res = app.ctx.submitSurvey({
    clientToken: token('noname'), route: 'DIRECT', satisfaction: 'USEFUL', intent: 'APPLY', questions: '',
    direct: { media: 'OPENWORK', wantsContact: true, name: '   ', email: 'a@example.com', phone: '', consent: true }
  });
  assertEqual(res.ok, false);
  const fields = res.errors.map((e) => e.field);
  assert(fields.indexOf('direct.name') >= 0, 'direct.name のエラーが必要: ' + JSON.stringify(fields));
  assertEqual(rowCount(app), before, '行を追加してはいけない');
  return res.errors[0].message;
});

test('C-2 メールアドレス形式チェック', () => {
  const invalids = ['abc', 'abc@', 'abc@def', 'a b@example.com', 'a@@example.com', 'a@example..com', 'a@.com', '@example.com'];
  invalids.forEach((email) => {
    assertEqual(app.ctx.isValidEmail_(email), false, '不正と判定されるべき: ' + email);
  });
  ['a@example.com', 'first.last+tag@sub.example.co.jp', 'x_y-z@example-domain.jp'].forEach((email) => {
    assertEqual(app.ctx.isValidEmail_(email), true, '正当と判定されるべき: ' + email);
  });
  const before = rowCount(app);
  const res = app.ctx.submitSurvey({
    clientToken: token('bademail'), route: 'DIRECT', satisfaction: 'USEFUL', intent: 'APPLY', questions: '',
    direct: { media: 'OPENWORK', wantsContact: true, name: '山田', email: 'yamada(at)example.com', phone: '', consent: true }
  });
  assertEqual(res.ok, false);
  assert(res.errors.some((e) => e.field === 'direct.email'), 'メール形式エラーが必要');
  assertEqual(rowCount(app), before);
  return '不正 ' + invalids.length + ' 件を検出';
});

test('C-3 不正な選択値（経路・媒体・満足度・意向）は保存しない', () => {
  const before = rowCount(app);
  const cases = [
    { name: '経路', payload: { route: 'HACK', satisfaction: 'USEFUL', intent: 'APPLY' }, field: 'route' },
    { name: '満足度', payload: { route: 'AGENT', satisfaction: '<script>', intent: 'APPLY' }, field: 'satisfaction' },
    { name: '意向', payload: { route: 'AGENT', satisfaction: 'USEFUL', intent: 'ALWAYS_APPLY' }, field: 'intent' },
    {
      name: '媒体', field: 'direct.media',
      payload: { route: 'DIRECT', satisfaction: 'USEFUL', intent: 'APPLY', direct: { media: 'FACEBOOK', wantsContact: false } }
    }
  ];
  cases.forEach((c) => {
    const res = app.ctx.submitSurvey(Object.assign({ clientToken: token('enum') }, c.payload));
    assertEqual(res.ok, false, c.name + ' は拒否されるべき');
    assert(res.errors.some((e) => e.field === c.field), c.name + ' のエラー field が想定と異なる: ' + JSON.stringify(res.errors));
  });
  assertEqual(rowCount(app), before, '行を追加してはいけない');
  return 'ホワイトリスト外 ' + cases.length + ' 件を拒否';
});

test('C-4 同意なしでは連絡先を受け付けない', () => {
  const before = rowCount(app);
  const res = app.ctx.submitSurvey({
    clientToken: token('noconsent'), route: 'UNKNOWN', satisfaction: 'USEFUL', intent: 'APPLY', questions: '',
    other: { source: '', wantsContact: true, name: '山田', email: 'yamada@example.com', phone: '', consent: false }
  });
  assertEqual(res.ok, false);
  assert(res.errors.some((e) => e.field === 'other.consent'), '同意エラーが必要');
  assertEqual(rowCount(app), before);
  return res.errors[0].message;
});

test('C-5 電話番号の形式チェック（任意項目）', () => {
  assertEqual(app.ctx.isValidPhone_(''), true, '空欄は許容');
  assertEqual(app.ctx.isValidPhone_('090-1234-5678'), true);
  assertEqual(app.ctx.isValidPhone_('+81 90 1234 5678'), true);
  assertEqual(app.ctx.isValidPhone_('090-1234'), false, '桁不足は不正');
  assertEqual(app.ctx.isValidPhone_('0901234567890123456'), false, '桁過多は不正');
  assertEqual(app.ctx.isValidPhone_('090-1234-ABCD'), false, '英字混在は不正');
  return '桁数・文字種を検証';
});

test('C-6 自由記述の長さ超過はエラーにする', () => {
  const before = rowCount(app);
  const res = app.ctx.submitSurvey({
    clientToken: token('longtext'), route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE',
    questions: 'あ'.repeat(2001), agent: {}
  });
  assertEqual(res.ok, false);
  assert(res.errors.some((e) => e.field === 'questions'), '文字数エラーが必要');
  assertEqual(rowCount(app), before);
  return '2000 文字超を拒否';
});

test('C-7 送信トークン不正は受け付けない', () => {
  ['', 'short', 'x'.repeat(65), '../../etc/passwd', '<script>alert(1)</script>'].forEach((t) => {
    const res = app.ctx.submitSurvey({ clientToken: t, route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE' });
    assertEqual(res.ok, false, 'トークン "' + t + '" は拒否されるべき');
    assert(res.errors.some((e) => e.field === 'clientToken'));
  });
  return '5 パターンを拒否';
});

test('C-8 数式インジェクションを無効化して保存する', () => {
  const evil = '=HYPERLINK("https://evil.example.com","当選のお知らせ")';
  const res = app.ctx.submitSurvey({
    clientToken: token('inject'), route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE',
    questions: '+1+1 cmd|" /C calc"!A0',
    agent: { company: evil, person: '-2+3', candidateName: '@SUM(A1:A9)' }
  });
  assert(res.ok, JSON.stringify(res));
  const sheet = app.responses;
  const row = rowById(app, res.responseId).__row;
  // 数式として登録されていないこと（= モック上で formula になっていないこと）
  [7, 8, 9, 10].forEach((col) => {
    assertEqual(sheet.__formula(row, col), '', '列 ' + col + ' が数式として保存されている');
  });
  const stored = sheet.getRange(row, 8, 1, 3).getValues()[0];
  assertEqual(stored[0], "'" + evil, 'エージェント会社名が無害化されていない: ' + stored[0]);
  assertEqual(stored[1], "'-2+3");
  assertEqual(stored[2], "'@SUM(A1:A9)");
  assertEqual(sheet.getRange(row, 7, 1, 1).getValues()[0][0], "'+1+1 cmd|\" /C calc\"!A0");
  return '= + - @ 始まりの 4 値を文字列化';
});

test('C-9 選考希望なしの場合、クライアントが連絡先を送ってきても保存しない', () => {
  const res = app.ctx.submitSurvey({
    clientToken: token('noapply'), route: 'DIRECT', satisfaction: 'NEUTRAL', intent: 'NO_APPLY', questions: '',
    direct: { media: 'OPENWORK', wantsContact: true, name: '保存 されない', email: 'never@example.com', phone: '09000000000', consent: true }
  });
  assert(res.ok, JSON.stringify(res));
  const row = rowById(app, res.responseId);
  assertEqual(row['候補者氏名'], '');
  assertEqual(row['メールアドレス'], '');
  assertEqual(row['電話番号'], '');
  assertEqual(row['追加案内希望'], '—');
  assertEqual(row['個人情報利用同意'], '');
  return '不要な個人情報を取得しない';
});

test('C-10 エージェント経由では連絡先を一切保存しない（企業直接連絡を作らない）', () => {
  const row = rowById(app, submitted.S02.responseId);
  assertEqual(row['メールアドレス'], '');
  assertEqual(row['電話番号'], '');
  assertEqual(row['利用スカウト媒体'], '');
  assertEqual(row['参加経路'], 'エージェント経由');
  return 'メール・電話・媒体は空のまま';
});

/* =========================================================================
   D. 二重送信・通信エラー・排他制御
   ========================================================================= */
section('D. 二重送信・通信エラー・排他制御');

test('D-1 同一トークンの二重送信は 1 件しか登録しない', () => {
  const app2 = bootInitialized();
  const payload = {
    clientToken: token('dup'), route: 'DIRECT', satisfaction: 'USEFUL', intent: 'APPLY', questions: '',
    direct: { media: 'OPENWORK', wantsContact: true, name: '二重 送信', email: 'dup@example.com', phone: '', consent: true }
  };
  const first = app2.ctx.submitSurvey(payload);
  const second = app2.ctx.submitSurvey(payload);
  const third = app2.ctx.submitSurvey(payload);
  assert(first.ok && second.ok && third.ok, '3 回とも成功として扱うべき（冪等）');
  assertEqual(first.duplicated, false);
  assertEqual(second.duplicated, true);
  assertEqual(third.duplicated, true);
  assertEqual(second.responseId, first.responseId, '同じ回答IDを返すべき');
  assertEqual(rowCount(app2), 1, '登録は 1 件だけであるべき');
  return '3 回送信 → 1 行・同一ID';
});

test('D-2 通信失敗後の再送で回答が保存され、重複しない', () => {
  const app3 = bootInitialized();
  const payload = {
    clientToken: token('retry'), route: 'UNKNOWN', satisfaction: 'USEFUL', intent: 'APPLY', questions: '再送テスト',
    other: { source: 'SNS', wantsContact: true, name: '再送 太郎', email: 'retry@example.com', phone: '', consent: true }
  };
  // 1 回目: ロックが取得できない（アクセス集中）状況を再現
  app3.env.store.lock.canLock = false;
  const failed = app3.ctx.submitSurvey(payload);
  assertEqual(failed.ok, false);
  assertEqual(failed.retryable, true, '再送可能として通知すべき');
  assert(failed.message.indexOf('再送信') >= 0, '再送を案内すべき: ' + failed.message);
  assertEqual(rowCount(app3), 0, '失敗時は行を作らない');

  // 2 回目: 同じトークンで再送 → 保存される
  app3.env.store.lock.canLock = true;
  const retried = app3.ctx.submitSurvey(payload);
  assert(retried.ok, JSON.stringify(retried));
  assertEqual(retried.duplicated, false);
  assertEqual(rowCount(app3), 1);

  // 3 回目: レスポンスが届かなかった場合を想定した再送 → 重複しない
  const again = app3.ctx.submitSurvey(payload);
  assertEqual(again.duplicated, true);
  assertEqual(again.responseId, retried.responseId);
  assertEqual(rowCount(app3), 1);
  return '失敗 → 再送 → 二重送信の順で 1 行';
});

test('D-3 保存処理の前後でスクリプトロックを取得・解放している', () => {
  const app4 = bootInitialized();
  const before = { acquired: app4.env.store.lock.acquired, released: app4.env.store.lock.released };
  app4.ctx.submitSurvey({
    clientToken: token('lock'), route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE', questions: '', agent: {}
  });
  const after = app4.env.store.lock;
  assertEqual(after.acquired - before.acquired, 1, 'ロック取得が 1 回であるべき');
  assertEqual(after.released - before.released, 1, 'ロック解放が 1 回であるべき');
  return '取得 1 / 解放 1';
});

test('D-4 回答IDはサーバー側発行で一意（200 件）', () => {
  const app5 = bootInitialized();
  const ids = {};
  for (let i = 0; i < 200; i++) {
    const res = app5.ctx.submitSurvey({
      clientToken: 'BULK' + String(i).padStart(4, '0') + 'xxxxxxxxxxxxxxxx',
      route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE', questions: '', agent: {}
    });
    assert(res.ok, '一括送信 ' + i + ' が失敗: ' + JSON.stringify(res));
    assert(!ids[res.responseId], '回答IDが重複: ' + res.responseId);
    ids[res.responseId] = true;
  }
  assertEqual(Object.keys(ids).length, 200);
  assertEqual(rowCount(app5), 200);
  return '200 件すべて一意';
});

test('D-5 スプレッドシート未初期化での送信はエラーメッセージを返し例外を漏らさない', () => {
  const app6 = bootApp(); // initializeSpreadsheet を実行しない
  const res = app6.ctx.submitSurvey({
    clientToken: token('noinit'), route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE', questions: '', agent: {}
  });
  assertEqual(res.ok, false);
  assertEqual(res.retryable, false);
  assert(res.message.indexOf('保存できませんでした') >= 0, 'メッセージが想定と異なる: ' + res.message);
  return res.message;
});

test('D-6 設定未完了時は送信を受け付けない', () => {
  const app7 = loadApp({ properties: {}, spreadsheetId: SSID });
  const res = app7.ctx.submitSurvey({
    clientToken: token('noconf'), route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE', questions: '', agent: {}
  });
  assertEqual(res.ok, false);
  assert(res.message.indexOf('設定が完了していません') >= 0, res.message);
  return res.message;
});

test('D-7 ログに個人情報を出力しない', () => {
  const app8 = bootInitialized();
  app8.ctx.submitSurvey({
    clientToken: token('log'), route: 'DIRECT', satisfaction: 'USEFUL', intent: 'APPLY',
    questions: '年収は秘密の質問です',
    direct: { media: 'OPENWORK', wantsContact: true, name: '個人 情報', email: 'privacy@example.com', phone: '09012345678', consent: true }
  });
  const logs = app8.env.store.logs.join('\n');
  ['個人 情報', 'privacy@example.com', '09012345678', '年収は秘密の質問です'].forEach((pii) => {
    assert(logs.indexOf(pii) < 0, 'ログに個人情報が出力されている: ' + pii);
  });
  assert(logs.indexOf('[submit] id=AKH-SEM-') >= 0, '監査用の回答IDログは残すべき');
  return 'ログ ' + app8.env.store.logs.length + ' 行に PII なし';
});

/* =========================================================================
   E. 集計ダッシュボード・選考希望者一覧
   ========================================================================= */
section('E. 集計ダッシュボード・選考希望者一覧');

test('E-1 ダッシュボードの数式結果とサーバー側再計算が一致する', () => {
  const report = app.ctx.verifyDashboardIntegrity();
  assert(report.indexOf('[NG]') < 0, '不一致あり:\n' + report);
  assert(report.indexOf('すべて一致しました') >= 0, report);
  return report.split('\n')[0].replace('--- ', '').replace(' ---', '');
});

test('E-2 全体集計 8 指標が実データと一致する', () => {
  const rows = app.responses.getRange(2, 1, rowCount(app), 19).getValues();
  const stats = app.ctx.computeStats_(rows);
  const cells = {
    B7: stats.total,
    B8: stats.byRoute['エージェント経由'],
    B9: stats.byRoute['自社スカウト経由'],
    B10: stats.byRoute['経路不明'],
    B11: stats.byIntent['ぜひ選考に進みたい'],
    B12: stats.byIntent['前向きに検討したい'],
    B13: stats.byIntent['追加情報を確認してから判断したい'],
    B14: stats.byIntent['現時点では選考を希望しない']
  };
  Object.keys(cells).forEach((a1) => {
    assertEqual(Number(app.dashboard.getRange(a1).getValue()), Number(cells[a1]), a1 + ' が不一致');
  });
  // 経路別の合計 = 総回答数
  assertEqual(cells.B8 + cells.B9 + cells.B10, cells.B7, '経路別合計が総数と一致しない');
  // 意向別の合計 = 総回答数
  assertEqual(cells.B11 + cells.B12 + cells.B13 + cells.B14, cells.B7, '意向別合計が総数と一致しない');
  return '総回答 ' + cells.B7 + ' 件／選考希望 ' + cells.B11 + ' 件';
});

test('E-3 経路 × 意向のクロス集計が行・列の合計と整合する', () => {
  const rows = app.responses.getRange(2, 1, rowCount(app), 19).getValues();
  const stats = app.ctx.computeStats_(rows);
  const routeRows = { 'エージェント経由': 18, '自社スカウト経由': 19, '経路不明': 20 };
  const intentCols = { 'ぜひ選考に進みたい': 3, '前向きに検討したい': 4, '追加情報を確認してから判断したい': 5, '現時点では選考を希望しない': 6 };
  Object.keys(routeRows).forEach((route) => {
    const r = routeRows[route];
    let rowSum = 0;
    Object.keys(intentCols).forEach((intent) => {
      const value = Number(app.dashboard.getRange(r, intentCols[intent], 1, 1).getValue());
      assertEqual(value, stats.cross[route][intent], route + ' × ' + intent);
      rowSum += value;
    });
    const total = Number(app.dashboard.getRange(r, 2, 1, 1).getValue());
    assertEqual(total, stats.byRoute[route], route + ' の回答数');
    assertEqual(rowSum, total, route + ' の行合計が回答数と一致しない');
  });
  // 合計行（21 行目）
  assertEqual(Number(app.dashboard.getRange('B21').getValue()), stats.total, '合計行の回答数');
  return '3 経路 × 4 意向 ＝ 12 セルが整合';
});

test('E-4 選考希望率が「経路別の回答者数」を母数に算出される', () => {
  const rows = app.responses.getRange(2, 1, rowCount(app), 19).getValues();
  const stats = app.ctx.computeStats_(rows);
  const cases = [
    { row: 25, route: 'エージェント経由' },
    { row: 26, route: '自社スカウト経由' }
  ];
  cases.forEach((c) => {
    const denom = stats.byRoute[c.route];
    const numer = stats.cross[c.route]['ぜひ選考に進みたい'];
    const rate = Number(app.dashboard.getRange(c.row, 4, 1, 1).getValue());
    assertEqual(Number(app.dashboard.getRange(c.row, 2, 1, 1).getValue()), denom, c.route + ' の分母');
    assertEqual(Number(app.dashboard.getRange(c.row, 3, 1, 1).getValue()), numer, c.route + ' の分子');
    assert(Math.abs(rate - numer / denom) < 1e-9, c.route + ' の選考希望率が不一致: ' + rate);
  });
  const overall = Number(app.dashboard.getRange('D27').getValue());
  assert(Math.abs(overall - stats.byIntent['ぜひ選考に進みたい'] / stats.total) < 1e-9, '全体の選考希望率が不一致');
  assertEqual(app.dashboard.getRange('D25').getNumberFormat(), '0.0%', 'パーセント書式であるべき');
  assert(String(app.dashboard.getRange('A28').getValue()).indexOf('セミナー参加者全体の選考希望率とは異なります') >= 0,
    '母数に関する注記が必要');
  return 'エージェント ' + (Number(app.dashboard.getRange('D25').getValue()) * 100).toFixed(1) + '% / 自社スカウト '
    + (Number(app.dashboard.getRange('D26').getValue()) * 100).toFixed(1) + '%';
});

test('E-5 0 件の経路でも選考希望率がエラー表示にならない', () => {
  const app9 = bootInitialized();
  assertEqual(app9.dashboard.getRange('D25').getValue(), '-', '0 除算は "-" を表示すべき');
  assertEqual(Number(app9.dashboard.getRange('B7').getValue()), 0, '回答 0 件');
  return '#DIV/0! を出さない';
});

test('E-6 選考希望者一覧が「ぜひ選考に進みたい」の回答のみを自動抽出する', () => {
  const expanded = app.shortlist.__expandArrayFormula(4, 1);
  const rows = app.responses.getRange(2, 1, rowCount(app), 19).getValues();
  const applyRows = rows.filter((r) => r[5] === 'ぜひ選考に進みたい');
  assertEqual(expanded.length, applyRows.length, '抽出件数が一致しない');
  assert(applyRows.length > 0, '検証用の選考希望データが必要');

  // ヘッダーの並び
  const headers = app.shortlist.getRange(3, 1, 1, 9).getValues()[0];
  assertDeepEqual(headers, ['回答日時', '参加経路', 'スカウト媒体', '候補者氏名', 'エージェント会社', '担当エージェント', 'メールアドレス', '質問事項', '対応ステータス']);

  // 期待値: 回答一覧の B,C,D,J,H,I,K,G,O 列を回答日時の降順で並べたもの
  const pick = [1, 2, 3, 9, 7, 8, 10, 6, 14];
  const expected = applyRows
    .slice()
    .sort((a, b) => b[1].getTime() - a[1].getTime())
    .map((r) => pick.map((i) => r[i]));
  assertDeepEqual(expanded, expected, '抽出内容・列順・並び順が一致しない');

  // 選考希望以外が混ざっていないこと（抽出行はすべて選考希望の回答に由来する）
  const applyTuples = applyRows.map((r) => JSON.stringify(pick.map((i) => r[i])));
  expanded.forEach((row) => {
    assertEqual(row.length, 9, '列数が 9 でない');
    assert(applyTuples.indexOf(JSON.stringify(row)) >= 0, '選考希望以外が抽出されている');
  });
  // 選考希望以外のメールアドレスが載っていないこと
  const nonApplyEmails = rows.filter((r) => r[5] !== 'ぜひ選考に進みたい' && r[10]).map((r) => String(r[10]));
  const listedEmails = expanded.map((r) => String(r[6]));
  nonApplyEmails.forEach((mail) => {
    assert(listedEmails.indexOf(mail) < 0, '選考希望以外のメールアドレスが抽出されている: ' + mail);
  });

  // 値の複製ではなく数式参照であること
  assert(app.shortlist.getRange('A4').getFormula().indexOf('QUERY') >= 0, 'QUERY 数式で参照すべき');
  assertEqual(app.shortlist.getRange('A5').getFormula(), '', '1 つの配列数式のみを使うべき');
  return applyRows.length + ' 件を抽出（数式参照・日時降順）';
});

test('E-7 選考希望が 0 件のときは案内文を表示する', () => {
  const app10 = bootInitialized();
  assertEqual(app10.shortlist.getRange('A4').getValue(), '（選考希望の回答はまだありません）');
  return 'IFERROR で空表示に対応';
});

test('E-8 媒体別内訳が媒体ごとの件数と一致する', () => {
  const rows = app.responses.getRange(2, 1, rowCount(app), 19).getValues();
  const stats = app.ctx.computeStats_(rows);
  const mediaLabels = ['OpenWork', 'ビズリーチ', 'リクルートダイレクトスカウト', 'その他', '覚えていない'];
  mediaLabels.forEach((label, i) => {
    const r = 32 + i;
    assertEqual(String(app.dashboard.getRange(r, 1, 1, 1).getValue()), label, '媒体名の並び');
    assertEqual(Number(app.dashboard.getRange(r, 2, 1, 1).getValue()), stats.byMedia[label], label + ' の件数');
  });
  const sum = mediaLabels.reduce((acc, l) => acc + stats.byMedia[l], 0);
  assertEqual(sum, stats.byRoute['自社スカウト経由'], '媒体別合計が自社スカウト経由の回答数と一致しない');
  return '5 媒体の合計 ' + sum + ' 件 = 自社スカウト経由回答数';
});

/* =========================================================================
   F. 公開画面の配信
   ========================================================================= */
section('F. 公開画面の配信');

test('F-1 設定完了後は doGet がアンケート画面を返す', () => {
  const out = app.ctx.doGet();
  assertEqual(out.__file, 'index');
  assertEqual(out.title, '旭化成ホームズ WEBセミナー アンケート');
  assert(out.metaTags.some((t) => t.name === 'viewport' && t.content.indexOf('width=device-width') >= 0),
    'スマートフォン向け viewport が必要');
  return 'index テンプレート／viewport 設定あり';
});

test('F-2 クライアントへ渡す初期データに機密情報が含まれない', () => {
  const boot = app.ctx.buildBootstrap_(app.ctx.getConfig_());
  const json = JSON.stringify(boot);
  assert(json.indexOf(SSID) < 0, 'スプレッドシート ID を渡してはいけない');
  assert(json.indexOf('SPREADSHEET_ID') < 0);
  assertEqual(boot.choices.route.length, 3);
  assertEqual(boot.choices.intent.length, 4);
  assertEqual(boot.choices.media.length, 5);
  assertEqual(boot.choices.satisfaction.length, 4);
  assert(!!boot.privacyPolicyUrl && !!boot.retentionMonths && !!boot.contactWindow, '利用目的表示に必要な情報が必要');
  return '選択肢のみ配信（ID・認証情報なし）';
});

test('F-3 回答データを読み出す公開 API が存在しない', () => {
  const exposed = Object.keys(app.ctx).filter((k) => typeof app.ctx[k] === 'function' && !/_$/.test(k));
  const allowed = ['doGet', 'include', 'submitSurvey', 'initializeSpreadsheet', 'setConfig', 'showConfigStatus', 'verifyDashboardIntegrity'];
  const unexpected = exposed.filter((name) => allowed.indexOf(name) < 0);
  assertDeepEqual(unexpected, [], '想定外の公開関数がある');
  // 回答を返す関数がないこと（submitSurvey は自分の送信結果のみ返す）
  const res = app.ctx.submitSurvey({
    clientToken: token('apicheck'), route: 'AGENT', satisfaction: 'USEFUL', intent: 'POSITIVE', questions: '', agent: {}
  });
  assertDeepEqual(Object.keys(res).sort(), ['completion', 'duplicated', 'ok', 'responseId'],
    '送信結果に他人の回答を含めてはいけない');
  return '公開関数 ' + exposed.length + ' 件（読み出し API なし）';
});

/* =========================================================================
   結果出力
   ========================================================================= */
const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;

console.log('\n==================================================');
console.log('合計 ' + results.length + ' 件 / 成功 ' + passed + ' / 失敗 ' + failed);
console.log('==================================================');

const lines = [];
lines.push('# 自動テスト実行結果');
lines.push('');
lines.push('`node tests/run-tests.js` の出力（自動生成）。');
lines.push('');
lines.push('- 実行日時: ' + new Date().toISOString());
lines.push('- 合計: ' + results.length + ' 件 / 成功: ' + passed + ' 件 / 失敗: ' + failed + ' 件');
lines.push('');
let lastSection = '';
results.forEach((r) => {
  if (r.section !== lastSection) {
    lines.push('');
    lines.push('## ' + r.section);
    lines.push('');
    lines.push('| 結果 | テスト | 補足 |');
    lines.push('| --- | --- | --- |');
    lastSection = r.section;
  }
  lines.push('| ' + (r.ok ? 'PASS' : 'FAIL') + ' | ' + r.name + ' | ' + String(r.note).replace(/\n/g, ' ').replace(/\|/g, '/') + ' |');
});
lines.push('');
fs.writeFileSync(path.join(__dirname, 'latest-report.md'), lines.join('\n'), 'utf8');

process.exit(failed === 0 ? 0 : 1);
