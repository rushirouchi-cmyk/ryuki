'use strict';
/**
 * build-preview.js
 * src/index.html の Apps Script テンプレート構文を解決して、
 * ブラウザ（およびスマートフォン実機確認）で開けるプレビュー HTML を生成する。
 *
 *   node tests/build-preview.js
 *   -> tests/preview/index.html
 *
 * 初期データ（boot）は本番と同じ buildBootstrap_() から生成するため、
 * 選択肢の表示内容はデプロイ後と一致する。
 * google.script.run はスタブに差し替え、サーバー保存は行わない。
 */

const fs = require('fs');
const path = require('path');
const { loadApp } = require('./harness/loader');

const SRC = path.join(__dirname, '..', 'src');
const OUT_DIR = path.join(__dirname, 'preview');

function buildBoot() {
  const SSID = 'preview-spreadsheet-id';
  const app = loadApp({
    properties: {
      SPREADSHEET_ID: SSID,
      PRIVACY_POLICY_URL: 'https://example.com/privacy',
      DATA_RETENTION_MONTHS: '12',
      CONTACT_WINDOW: '旭化成ホームズ株式会社 人事部 中途採用担当',
      CONTACT_EMAIL: 'seminar-survey@example.com'
    },
    spreadsheetId: SSID
  });
  return app.ctx.buildBootstrap_(app.ctx.getConfig_());
}

/** google.script.run のスタブ。保存はせず、完了画面の確認用に固定応答を返す。 */
const STUB = `
<script>
(function () {
  window.__STUB__ = { calls: [], mode: 'success', delayMs: 120 };
  var completionByCase = {
    'AGENT|APPLY': {
      pattern: '①エージェント経由x選考希望',
      title: 'ご回答ありがとうございました。',
      lines: [
        '選考をご希望いただきありがとうございます。',
        '今後の選考については、ご紹介元のエージェントを通じてご案内いたします。',
        'ご紹介元が特定できない場合は、お手数ですが担当エージェントへ選考希望の旨をお伝えください。'
      ]
    },
    'DIRECT|APPLY': {
      pattern: '②直接スカウトx選考希望',
      title: 'ご回答ありがとうございました。',
      lines: ['選考をご希望いただきありがとうございます。', 'ご登録いただいたご連絡先に、採用担当より今後の選考についてご案内いたします。']
    },
    'DEFAULT': {
      pattern: '③追加情報希望',
      title: 'ご回答ありがとうございました。',
      lines: ['いただいたご質問やご意向を確認し、連絡をご希望された方には適切な窓口からご案内いたします。']
    }
  };
  function makeRunner() {
    var success = null, failure = null;
    var runner = {
      withSuccessHandler: function (fn) { success = fn; return runner; },
      withFailureHandler: function (fn) { failure = fn; return runner; },
      submitSurvey: function (payload) {
        window.__STUB__.calls.push(payload);
        setTimeout(function () {
          var mode = window.__STUB__.mode;
          if (mode === 'network-error') {
            failure(new Error('stubbed network error'));
            return;
          }
          if (mode === 'server-error') {
            success({ ok: false, message: '送信中にエラーが発生しました。ご回答内容は保持されていますので、「再送信」をお試しください。', retryable: true });
            return;
          }
          if (mode === 'validation-error') {
            success({ ok: false, message: 'ご入力内容をご確認ください。', errors: [{ field: 'direct.email', message: 'メールアドレスの形式をご確認ください。' }] });
            return;
          }
          var key = payload.route + '|' + payload.intent;
          success({
            ok: true,
            responseId: 'AKH-SEM-20260917-PREVIEW1',
            duplicated: false,
            completion: completionByCase[key] || completionByCase.DEFAULT
          });
        }, window.__STUB__.delayMs);
      }
    };
    return runner;
  }
  window.google = { script: { run: makeRunner(), host: {} } };
  Object.defineProperty(window.google.script, 'run', { get: makeRunner });
})();
</script>
`;

function build() {
  const index = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  const styles = fs.readFileSync(path.join(SRC, 'styles.html'), 'utf8');
  const script = fs.readFileSync(path.join(SRC, 'script.html'), 'utf8');
  const boot = buildBoot();

  let html = index
    .replace("<?!= include('styles'); ?>", styles)
    .replace("<?!= include('script'); ?>", STUB + script)
    .replace(/<\?!= JSON\.stringify\(boot\)[^?]*\?>/, JSON.stringify(boot).replace(/</g, '\\u003c'));

  if (html.indexOf('<?') >= 0) {
    throw new Error('未解決のテンプレート構文が残っています: ' + html.slice(html.indexOf('<?'), html.indexOf('<?') + 80));
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), html, 'utf8');
  return path.join(OUT_DIR, 'index.html');
}

if (require.main === module) {
  const out = build();
  console.log('プレビューを生成しました: ' + out);
}

module.exports = { build, OUT_DIR };
