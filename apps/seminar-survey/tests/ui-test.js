'use strict';
/**
 * ui-test.js
 * 画面（HTML/CSS/JS）の動作確認。Chromium を実際に起動し、
 * スマートフォン幅（375px）と狭幅（320px）でレイアウト・遷移・送信制御を検証する。
 *
 *   node tests/ui-test.js
 *
 * サーバー呼び出しは tests/build-preview.js のスタブに差し替えているため、
 * スプレッドシートへは書き込まない。スクリーンショットは tests/screenshots/ に出力する。
 */

const fs = require('fs');
const http = require('http');
const path = require('path');

// Playwright はグローバルインストールを参照する
const requirePlaywright = () => {
  try {
    return require('playwright');
  } catch (e) {
    const globalPath = '/opt/node22/lib/node_modules/playwright';
    return require(globalPath);
  }
};

const { build, OUT_DIR } = require('./build-preview');

const SHOT_DIR = path.join(__dirname, 'screenshots');
const results = [];

function record(name, ok, note) {
  results.push({ name, ok, note: note || '' });
  console.log('  [' + (ok ? 'PASS' : 'FAIL') + '] ' + name + (note ? ' — ' + note : ''));
}

async function test(name, fn) {
  try {
    const note = await fn();
    record(name, true, note);
  } catch (e) {
    record(name, false, e.message);
    if (process.env.VERBOSE) console.log(e.stack);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error((message || 'mismatch') + ' / expected=' + JSON.stringify(expected) + ' actual=' + JSON.stringify(actual));
  }
}

/** 静的ファイルサーバー（localStorage を使うため file:// ではなく http:// で開く） */
function startServer(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const file = path.join(dir, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

/* ---------- ページ操作ヘルパー ---------- */
const choose = (page, containerId, code) => page.click('#' + containerId + ' .option[data-code="' + code + '"]');
const next = (page) => page.click('#btn-next');
const back = (page) => page.click('#btn-back');
const visible = (page, selector) => page.isVisible(selector);
const text = (page, selector) => page.textContent(selector);

async function noHorizontalOverflow(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth };
  });
}

async function main() {
  build();
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const { chromium } = requirePlaywright();
  const { server, port } = await startServer(OUT_DIR);
  const url = 'http://127.0.0.1:' + port + '/index.html';

  const browser = await chromium.launch({
    executablePath: process.env.PW_CHROMIUM || undefined,
    args: ['--no-sandbox']
  });

  const openPage = async (width, height) => {
    const context = await browser.newContext({
      viewport: { width: width || 375, height: height || 812 },
      deviceScaleFactor: 1,
      isMobile: true,
      hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(url, { waitUntil: 'load' });
    page.__errors = errors;
    return { context, page };
  };

  console.log('\n=== G. 画面表示・操作（Chromium / 375px） ===');

  // ---------------------------------------------------------------- U-1
  await test('U-1 375px で初期表示が崩れず、進捗が 1/4 と表示される', async () => {
    const { context, page } = await openPage(375, 812);
    const sizes = await noHorizontalOverflow(page);
    assert(sizes.scrollWidth <= sizes.innerWidth + 1, '横スクロールが発生: ' + JSON.stringify(sizes));
    assertEqual(await text(page, '#progressStep'), '1');
    assertEqual(await text(page, '#progressTotal'), '4');
    assert(await visible(page, '#step-route'), '画面1 が表示されていない');
    assert(!(await visible(page, '#btn-back')), '最初の画面では戻るボタンを出さない');
    const optionCount = await page.$$eval('#opt-route .option', (els) => els.length);
    assertEqual(optionCount, 3, '参加経路の選択肢は 3 つ');
    await page.screenshot({ path: path.join(SHOT_DIR, '01-route-375.png'), fullPage: true });
    assertEqual(page.__errors.length, 0, 'JS エラー: ' + page.__errors.join(' / '));
    await context.close();
    return '横幅 ' + sizes.scrollWidth + 'px / 選択肢 3 件';
  });

  // ---------------------------------------------------------------- U-2
  await test('U-2 未選択のまま「次へ」を押すとエラーを表示して進まない', async () => {
    const { context, page } = await openPage();
    await next(page);
    assert(await visible(page, '#alertBox'), '共通エラーが表示されていない');
    assert((await text(page, '#alertBox')).indexOf('ご案内元をお選びください') >= 0, 'エラー文言が不適切');
    assert(await visible(page, '#step-route'), '画面1 に留まるべき');
    await page.screenshot({ path: path.join(SHOT_DIR, '02-validation-375.png'), fullPage: true });
    await context.close();
    return '画面1 に留まりエラー表示';
  });

  // ---------------------------------------------------------------- U-3
  await test('U-3 エージェント経由×選考希望の 5 画面を通しで完了できる', async () => {
    const { context, page } = await openPage();
    await choose(page, 'opt-route', 'AGENT');
    await next(page);
    assert(await visible(page, '#step-common'), '画面2 に遷移していない');
    assertEqual(await text(page, '#progressStep'), '2');
    await choose(page, 'opt-satisfaction', 'VERY_USEFUL');
    await choose(page, 'opt-intent', 'APPLY');
    await page.fill('#in-questions', '年収レンジと評価制度について知りたいです。');
    assertEqual(await text(page, '#count-questions'), '21', '文字数カウンタが動作していない');
    await page.screenshot({ path: path.join(SHOT_DIR, '03-common-375.png'), fullPage: true });
    await next(page);

    assert(await visible(page, '#step-agent'), '画面3-A に遷移していない');
    assert(await visible(page, '#agent-apply-note'), '選考希望者への入力促進メッセージが必要');
    assert(!(await visible(page, '#step-direct')), '3-B が同時に表示されてはいけない');
    await page.fill('#in-agent-company', '株式会社キャリアブリッジ');
    await page.fill('#in-agent-person', '佐藤');
    await page.fill('#in-agent-name', '田中 一郎');
    await page.screenshot({ path: path.join(SHOT_DIR, '04-agent-375.png'), fullPage: true });
    await next(page);

    assert(await visible(page, '#step-confirm'), '確認画面に遷移していない');
    const summary = await text(page, '#summary');
    ['人材紹介エージェントから案内された', '非常に参考になった', 'ぜひ選考に進みたい', '株式会社キャリアブリッジ', '田中 一郎']
      .forEach((needle) => assert(summary.indexOf(needle) >= 0, '確認画面に ' + needle + ' がない'));
    assertEqual(await text(page, '#btn-next'), '送信する');
    await page.screenshot({ path: path.join(SHOT_DIR, '05-confirm-375.png'), fullPage: true });

    await next(page);
    await page.waitForSelector('#step-done', { state: 'visible', timeout: 5000 });
    const done = await text(page, '#done-lines');
    assert(done.indexOf('ご紹介元のエージェントを通じてご案内いたします') >= 0, '完了画面パターン①の文言がない: ' + done);
    assertEqual(await text(page, '#done-response-id'), 'AKH-SEM-20260917-PREVIEW1');
    assert(!(await visible(page, '#actions')), '完了後は操作ボタンを隠すべき');
    assert(!(await visible(page, '#progressWrap')), '完了後は進捗バーを隠すべき');
    await page.screenshot({ path: path.join(SHOT_DIR, '06-done-375.png'), fullPage: true });
    const calls = await page.evaluate(() => window.__STUB__.calls.length);
    assertEqual(calls, 1, '送信は 1 回だけ');
    assertEqual(page.__errors.length, 0, 'JS エラー: ' + page.__errors.join(' / '));
    await context.close();
    return '画面1→5 を完走／送信 1 回';
  });

  // ---------------------------------------------------------------- U-4
  await test('U-4 「戻る」で前の画面に戻り、入力済みの回答が保持される', async () => {
    const { context, page } = await openPage();
    await choose(page, 'opt-route', 'AGENT');
    await next(page);
    await choose(page, 'opt-satisfaction', 'USEFUL');
    await choose(page, 'opt-intent', 'POSITIVE');
    await page.fill('#in-questions', '転勤について');
    await next(page);
    await page.fill('#in-agent-company', '〇〇株式会社');
    await back(page);
    assert(await visible(page, '#step-common'), '画面2 に戻っていない');
    assertEqual(await page.inputValue('#in-questions'), '転勤について', '自由記述が保持されていない');
    const selected = await page.$$eval('#opt-intent .option.selected .text', (els) => els.map((e) => e.textContent));
    assertEqual(selected.length, 1, '選択状態が保持されていない');
    assertEqual(selected[0], '前向きに検討したい');
    await back(page);
    assert(await visible(page, '#step-route'), '画面1 に戻っていない');
    const routeSelected = await page.$$eval('#opt-route .option.selected', (els) => els.length);
    assertEqual(routeSelected, 1, '経路の選択状態が保持されていない');
    // 再度進めばエージェント画面の入力も残っている
    await next(page);
    await next(page);
    assertEqual(await page.inputValue('#in-agent-company'), '〇〇株式会社', 'エージェント会社名が保持されていない');
    await context.close();
    return '3 画面分の入力を保持';
  });

  // ---------------------------------------------------------------- U-5
  await test('U-5 自社スカウト経由：連絡希望時の必須チェックと同意取得が機能する', async () => {
    const { context, page } = await openPage();
    await choose(page, 'opt-route', 'DIRECT');
    await next(page);
    await choose(page, 'opt-satisfaction', 'VERY_USEFUL');
    await choose(page, 'opt-intent', 'APPLY');
    await next(page);
    assert(await visible(page, '#step-direct'), '画面3-B に遷移していない');
    assertEqual((await text(page, '#direct-contact-label')).trim(), '選考に進むためのご案内を希望されますか？',
      'Q2=A のときの Q5 文言が違う');
    assert(!(await visible(page, '#direct-contact-fields')), '希望を選ぶ前に連絡先欄を出さない');

    await next(page); // 媒体・希望が未選択
    assert((await text(page, '#alertBox')).indexOf('媒体をお選びください') >= 0, '媒体未選択エラーが必要');

    await choose(page, 'opt-media', 'OPENWORK');
    await choose(page, 'opt-direct-wish', 'yes');
    assert(await visible(page, '#direct-contact-fields'), '希望する場合は連絡先欄を表示すべき');
    const privacy = await text(page, '#direct-privacy');
    ['利用目的', '保存期間', 'お問い合わせ窓口'].forEach((needle) =>
      assert(privacy.indexOf(needle) >= 0, '利用目的の説明に ' + needle + ' がない'));

    await page.fill('#in-direct-name', '鈴木 花子');
    await page.fill('#in-direct-email', 'hanako(at)example.com');
    await next(page);
    let alertText = await text(page, '#alertBox');
    assert(alertText.indexOf('メールアドレスの形式') >= 0, 'メール形式エラーが必要: ' + alertText);
    assert(alertText.indexOf('同意') >= 0, '同意エラーが必要');
    await page.screenshot({ path: path.join(SHOT_DIR, '07-direct-error-375.png'), fullPage: true });

    await page.fill('#in-direct-email', 'hanako.suzuki@example.com');
    await page.click('#opt-direct-consent');
    await next(page);
    assert(await visible(page, '#step-confirm'), '修正後は確認画面へ進むべき');
    const summary = await text(page, '#summary');
    assert(summary.indexOf('hanako.suzuki@example.com') >= 0, '確認画面にメールが表示されない');
    assert(summary.indexOf('OpenWork') >= 0, '確認画面に媒体が表示されない');
    await next(page);
    await page.waitForSelector('#step-done', { state: 'visible', timeout: 5000 });
    const done = await text(page, '#done-lines');
    assert(done.indexOf('採用担当より今後の選考についてご案内') >= 0, '完了画面パターン②の文言がない');
    await context.close();
    return '必須・形式・同意の 3 種を検出';
  });

  // ---------------------------------------------------------------- U-6
  await test('U-6 「選考を希望しない」を選ぶと連絡希望の質問を表示しない', async () => {
    const { context, page } = await openPage();
    await choose(page, 'opt-route', 'DIRECT');
    await next(page);
    await choose(page, 'opt-satisfaction', 'NEUTRAL');
    await choose(page, 'opt-intent', 'NO_APPLY');
    await next(page);
    assert(await visible(page, '#step-direct'));
    assert(!(await visible(page, '#q-direct-contact')), '連絡希望の質問を表示してはいけない');
    assert(!(await visible(page, '#direct-contact-fields')), '連絡先欄を表示してはいけない');
    await choose(page, 'opt-media', 'RECRUIT_DIRECT');
    await next(page);
    assert(await visible(page, '#step-confirm'));
    const summary = await text(page, '#summary');
    assert(summary.indexOf('メールアドレス') < 0, '確認画面に連絡先を出してはいけない');
    await context.close();
    return '連絡先の入力欄・確認欄を非表示';
  });

  // ---------------------------------------------------------------- U-7
  await test('U-7 送信中はローディングを表示し、二度押ししても送信は 1 回', async () => {
    const { context, page } = await openPage();
    await page.evaluate(() => { window.__STUB__.delayMs = 700; });
    await choose(page, 'opt-route', 'UNKNOWN');
    await next(page);
    await choose(page, 'opt-satisfaction', 'USEFUL');
    await choose(page, 'opt-intent', 'NEED_INFO');
    await next(page);
    await page.fill('#in-other-source', 'SNS で見かけました');
    await choose(page, 'opt-other-wish', 'no');
    await next(page);
    await next(page); // 送信
    await page.waitForSelector('#overlay.show', { timeout: 2000 });
    assert(await visible(page, '#overlay'), 'ローディングが表示されない');
    assertEqual(await page.getAttribute('#btn-next', 'disabled'), '', '送信中はボタンを無効化すべき');
    await page.screenshot({ path: path.join(SHOT_DIR, '08-loading-375.png') });
    // 送信中に何度クリックしても送信は増えない（JS 側で強制クリック）
    await page.evaluate(() => {
      document.getElementById('btn-next').disabled = false;
      document.getElementById('btn-next').click();
      document.getElementById('btn-next').click();
    });
    await page.waitForSelector('#step-done', { state: 'visible', timeout: 5000 });
    const calls = await page.evaluate(() => window.__STUB__.calls.length);
    assertEqual(calls, 1, '二重送信が発生: ' + calls + ' 回');
    await context.close();
    return '多重クリックでも送信 1 回';
  });

  // ---------------------------------------------------------------- U-8
  await test('U-8 通信エラー時は回答を保持し、同じ送信トークンで再送できる', async () => {
    const { context, page } = await openPage();
    await page.evaluate(() => { window.__STUB__.mode = 'network-error'; });
    await choose(page, 'opt-route', 'DIRECT');
    await next(page);
    await choose(page, 'opt-satisfaction', 'USEFUL');
    await choose(page, 'opt-intent', 'NEED_INFO');
    await page.fill('#in-questions', '退職金制度について知りたい');
    await next(page);
    await choose(page, 'opt-media', 'BIZREACH');
    await choose(page, 'opt-direct-wish', 'no');
    await next(page);
    await next(page); // 送信 → 失敗
    await page.waitForSelector('#alertBox.show', { timeout: 5000 });
    const alertText = await text(page, '#alertBox');
    assert(alertText.indexOf('通信エラー') >= 0, '通信エラーの案内が必要: ' + alertText);
    assert(alertText.indexOf('ご回答内容は保持されています') >= 0, '回答保持の案内が必要');
    assertEqual(await text(page, '#btn-next'), '再送信する', '再送ボタンに切り替わるべき');
    assert(await visible(page, '#step-confirm'), '確認画面に留まるべき');
    assert(!(await visible(page, '#overlay')), 'ローディングを閉じるべき');
    await page.screenshot({ path: path.join(SHOT_DIR, '09-network-error-375.png'), fullPage: true });

    // localStorage に回答が退避されている
    const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem('akh-seminar-survey-v1')));
    assertEqual(stored.state.questions, '退職金制度について知りたい', '回答が保存されていない');
    assertEqual(stored.state.direct.media, 'BIZREACH');

    // 再送 → 成功。送信トークンは 1 回目と同一（サーバー側で冪等に処理される）
    await page.evaluate(() => { window.__STUB__.mode = 'success'; });
    await next(page);
    await page.waitForSelector('#step-done', { state: 'visible', timeout: 5000 });
    const tokens = await page.evaluate(() => window.__STUB__.calls.map((c) => c.clientToken));
    assertEqual(tokens.length, 2, '送信は 2 回試行されるべき');
    assertEqual(tokens[0], tokens[1], '再送時の送信トークンが変わってはいけない');
    await context.close();
    return '同一トークンで再送成功';
  });

  // ---------------------------------------------------------------- U-9
  await test('U-9 送信後にリロードしても完了画面が表示され、再送信されない', async () => {
    const { context, page } = await openPage();
    await choose(page, 'opt-route', 'AGENT');
    await next(page);
    await choose(page, 'opt-satisfaction', 'USEFUL');
    await choose(page, 'opt-intent', 'APPLY');
    await next(page);
    await page.fill('#in-agent-company', '〇〇株式会社');
    await next(page);
    await next(page);
    await page.waitForSelector('#step-done', { state: 'visible', timeout: 5000 });

    await page.reload({ waitUntil: 'load' });
    assert(await visible(page, '#step-done'), 'リロード後も完了画面を表示すべき');
    const calls = await page.evaluate(() => window.__STUB__.calls.length);
    assertEqual(calls, 0, 'リロードで再送信してはいけない（今回の読み込みで 0 回）');
    // 端末に個人情報を残さない
    const stored = await page.evaluate(() => window.localStorage.getItem('akh-seminar-survey-v1'));
    assert(stored.indexOf('〇〇株式会社') < 0, '送信後の端末に入力内容を残してはいけない');
    // 別の回答者向けにリセットできる
    await page.click('#btn-restart');
    await page.waitForSelector('#step-route', { state: 'visible', timeout: 5000 });
    assertEqual(await page.$$eval('#opt-route .option.selected', (e) => e.length), 0, 'リセット後は未選択であるべき');
    await context.close();
    return 'リロード時の重複送信なし／PII を残さない';
  });

  // ---------------------------------------------------------------- U-10
  await test('U-10 タップ領域が 44px 以上で、320px 幅でもレイアウトが崩れない', async () => {
    const { context, page } = await openPage(320, 640);
    const sizes = await noHorizontalOverflow(page);
    assert(sizes.scrollWidth <= sizes.innerWidth + 1, '320px で横スクロールが発生: ' + JSON.stringify(sizes));
    const boxes = await page.$$eval('#opt-route .option, #btn-next', (els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { h: Math.round(r.height), w: Math.round(r.width) };
    }));
    boxes.forEach((b) => assert(b.h >= 44, 'タップ領域が小さい: ' + JSON.stringify(b)));
    await page.screenshot({ path: path.join(SHOT_DIR, '10-route-320.png'), fullPage: true });
    await context.close();
    return '最小タップ高 ' + Math.min.apply(null, boxes.map((b) => b.h)) + 'px / 横幅 ' + sizes.scrollWidth + 'px';
  });

  // ---------------------------------------------------------------- U-11
  await test('U-11 PC 幅（1280px）でも読みやすい幅に収まる', async () => {
    const { context, page } = await openPage(1280, 900);
    const width = await page.$eval('.container', (el) => Math.round(el.getBoundingClientRect().width));
    assert(width <= 600, 'コンテンツ幅が広すぎる: ' + width);
    await page.screenshot({ path: path.join(SHOT_DIR, '11-route-1280.png'), fullPage: true });
    await context.close();
    return 'コンテンツ幅 ' + width + 'px';
  });

  // ---------------------------------------------------------------- U-12
  await test('U-12 サーバー側バリデーションエラーを該当欄に反映する', async () => {
    const { context, page } = await openPage();
    await page.evaluate(() => { window.__STUB__.mode = 'validation-error'; });
    await choose(page, 'opt-route', 'DIRECT');
    await next(page);
    await choose(page, 'opt-satisfaction', 'USEFUL');
    await choose(page, 'opt-intent', 'APPLY');
    await next(page);
    await choose(page, 'opt-media', 'OPENWORK');
    await choose(page, 'opt-direct-wish', 'yes');
    await page.fill('#in-direct-name', '山田 太郎');
    await page.fill('#in-direct-email', 'taro@example.com');
    await page.click('#opt-direct-consent');
    await next(page);
    await next(page); // 送信 → サーバー側エラー
    await page.waitForSelector('#alertBox.show', { timeout: 5000 });
    assert((await text(page, '#alertBox')).indexOf('メールアドレスの形式') >= 0, 'サーバーのメッセージを表示すべき');
    await back(page);
    const hasError = await page.$eval('#field-direct-email', (el) => el.classList.contains('has-error'));
    assert(hasError, '該当欄をエラー表示にすべき');
    await context.close();
    return 'field 指定を該当入力欄に反映';
  });

  // ---------------------------------------------------------------- U-13
  await test('U-13 同意チェックボックスが選択状態を明確に表示する', async () => {
    const { context, page } = await openPage();
    await choose(page, 'opt-route', 'DIRECT');
    await next(page);
    await choose(page, 'opt-satisfaction', 'USEFUL');
    await choose(page, 'opt-intent', 'APPLY');
    await next(page);
    await choose(page, 'opt-media', 'OPENWORK');
    await choose(page, 'opt-direct-wish', 'yes');

    const measure = () => page.evaluate(() => {
      const label = document.getElementById('opt-direct-consent');
      const mark = label.querySelector('.mark');
      const txt = label.querySelector('.text');
      const m = mark.getBoundingClientRect();
      const t = txt.getBoundingClientRect();
      return {
        markW: Math.round(m.width), markH: Math.round(m.height),
        overlap: m.right > t.left + 1,
        selected: label.classList.contains('selected'),
        markBg: getComputedStyle(mark).backgroundColor
      };
    });

    const off = await measure();
    assertEqual(off.markW, 20, 'チェックボックスの幅が崩れている');
    assertEqual(off.markH, 20, 'チェックボックスの高さが崩れている');
    assert(!off.overlap, 'チェックボックスとテキストが重なっている');
    assertEqual(off.selected, false);

    await page.click('#opt-direct-consent');
    const on = await measure();
    assertEqual(on.selected, true, 'チェック後に選択状態が付与されていない');
    assert(on.markBg !== off.markBg, '選択状態が視覚的に変化していない');
    assertEqual(on.markW, 20, 'チェック後に幅が崩れている');
    assert(!on.overlap, 'チェック後にテキストと重なっている');
    await context.close();
    return '20x20 / 選択時に塗り分け';
  });

  await browser.close();
  server.close();

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log('\n==================================================');
  console.log('画面テスト 合計 ' + results.length + ' 件 / 成功 ' + passed + ' / 失敗 ' + failed);
  console.log('==================================================');

  const lines = ['# 画面テスト実行結果（Chromium）', '', '`node tests/ui-test.js` の出力（自動生成）。', '',
    '- 実行日時: ' + new Date().toISOString(),
    '- 合計: ' + results.length + ' 件 / 成功: ' + passed + ' 件 / 失敗: ' + failed + ' 件',
    '- スクリーンショット: `tests/screenshots/`', '',
    '| 結果 | テスト | 補足 |', '| --- | --- | --- |'];
  results.forEach((r) => {
    lines.push('| ' + (r.ok ? 'PASS' : 'FAIL') + ' | ' + r.name + ' | ' + String(r.note).replace(/\|/g, '/') + ' |');
  });
  fs.writeFileSync(path.join(__dirname, 'latest-ui-report.md'), lines.join('\n') + '\n', 'utf8');

  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
