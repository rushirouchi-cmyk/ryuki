'use strict';
/**
 * consent-shot.js
 * 同意チェックボックスの未選択／選択状態を拡大して目視確認するための補助スクリプト。
 *   node tests/consent-shot.js
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { build, OUT_DIR } = require('./build-preview');

const playwright = (() => {
  try { return require('playwright'); } catch (e) { return require('/opt/node22/lib/node_modules/playwright'); }
})();

(async () => {
  build();
  const server = http.createServer((req, res) => {
    fs.readFile(path.join(OUT_DIR, 'index.html'), (err, data) => {
      res.writeHead(err ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(err ? 'nf' : data);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';

  const browser = await playwright.chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 4 });
  await page.goto(url);
  await page.click('#opt-route .option[data-code="DIRECT"]');
  await page.click('#btn-next');
  await page.click('#opt-satisfaction .option[data-code="USEFUL"]');
  await page.click('#opt-intent .option[data-code="APPLY"]');
  await page.click('#btn-next');
  await page.click('#opt-media .option[data-code="OPENWORK"]');
  await page.click('#opt-direct-wish .option[data-code="yes"]');
  const dir = path.join(__dirname, 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  await page.locator('#field-direct-consent').screenshot({ path: path.join(dir, 'consent-off.png') });
  await page.click('#opt-direct-consent');
  await page.locator('#field-direct-consent').screenshot({ path: path.join(dir, 'consent-on.png') });
  console.log('saved consent-off.png / consent-on.png');
  await browser.close();
  server.close();
})();
