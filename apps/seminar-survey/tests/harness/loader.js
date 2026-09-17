'use strict';
/**
 * loader.js
 * src/*.gs を連結して Node.js の VM 上で評価し、Apps Script と同じ
 * 「全ファイルが 1 つのグローバルスコープを共有する」状態を再現する。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createGasEnvironment } = require('./gas-mock');

const SRC_DIR = path.join(__dirname, '..', '..', 'src');

/** Apps Script と同じく読み込み順は問わないが、再現性のため固定する */
const GS_FILES = ['Constants.gs', 'Config.gs', 'Validation.gs', 'Setup.gs', 'Repository.gs', 'WebApp.gs'];

/**
 * @param {!Object} options {properties, spreadsheetId}
 * @return {{ctx: !Object, env: !Object}}
 */
function loadApp(options) {
  const env = createGasEnvironment(options);
  const sandbox = Object.assign({}, env.globals);
  const context = vm.createContext(sandbox);

  GS_FILES.forEach((file) => {
    const code = fs.readFileSync(path.join(SRC_DIR, file), 'utf8');
    vm.runInContext(code, context, { filename: file });
  });

  return { ctx: sandbox, env };
}

module.exports = { loadApp, GS_FILES, SRC_DIR };
