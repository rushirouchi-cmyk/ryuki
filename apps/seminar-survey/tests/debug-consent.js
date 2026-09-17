'use strict';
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
  const browser = await playwright.chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await page.goto('http://127.0.0.1:' + server.address().port + '/');
  await page.click('#opt-route .option[data-code="DIRECT"]');
  await page.click('#btn-next');
  await page.click('#opt-satisfaction .option[data-code="USEFUL"]');
  await page.click('#opt-intent .option[data-code="APPLY"]');
  await page.click('#btn-next');
  await page.click('#opt-media .option[data-code="OPENWORK"]');
  await page.click('#opt-direct-wish .option[data-code="yes"]');

  const info = await page.evaluate(() => {
    const out = {};
    const label = document.getElementById('opt-direct-consent');
    const mark = label.querySelector('.mark');
    const txt = label.querySelector('.text');
    const cs = getComputedStyle(mark);
    out.label = label.getBoundingClientRect().toJSON();
    out.mark = mark.getBoundingClientRect().toJSON();
    out.text = txt.getBoundingClientRect().toJSON();
    out.markStyle = { display: cs.display, width: cs.width, height: cs.height, flex: cs.flex, border: cs.borderWidth, position: cs.position };
    out.labelDisplay = getComputedStyle(label).display;
    return out;
  });
  console.log(JSON.stringify(info, null, 2));
  // radio の .mark と比較
  const radio = await page.evaluate(() => {
    const m = document.querySelector('#opt-media .option .mark');
    const cs = getComputedStyle(m);
    return { rect: m.getBoundingClientRect().toJSON(), display: cs.display, width: cs.width };
  });
  console.log('RADIO', JSON.stringify(radio));
  await browser.close();
  server.close();
})();
