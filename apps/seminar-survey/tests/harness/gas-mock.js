'use strict';
/**
 * gas-mock.js
 * Google Apps Script のサービス（SpreadsheetApp / PropertiesService / LockService …）を
 * Node.js 上で再現する軽量モック。
 *
 * 目的は「Apps Script へデプロイする前に、サーバー側ロジックを実際に動かして検証する」こと。
 * セルには値と数式を区別して保持し、数式は tests/harness/formula.js のミニ数式エンジンで
 * 評価するため、ダッシュボードの集計数式そのものを検証できる。
 */

const { evaluateFormula } = require('./formula');

const DEFAULT_MAX_ROWS = 1000;
const DEFAULT_MAX_COLS = 26;

class MockSheet {
  constructor(name, spreadsheet) {
    this.name = name;
    this.ss = spreadsheet;
    this.cells = new Map();          // "r:c" -> {v} | {f}
    this.numberFormats = new Map();  // "r:c" -> string
    this.columnWidths = new Map();
    this.frozenRows = 0;
    this.hidden = false;
    this.protections = [];
    this.dataValidations = new Map();
    this.maxRows = DEFAULT_MAX_ROWS;
    this.maxCols = DEFAULT_MAX_COLS;
  }

  // ---- 内部ユーティリティ ----
  static key(r, c) { return r + ':' + c; }

  __setCell(r, c, value) {
    const k = MockSheet.key(r, c);
    if (value === '' || value === null || value === undefined) {
      this.cells.set(k, { v: '' });
      return;
    }
    if (typeof value === 'string' && value.charAt(0) === '=') {
      this.cells.set(k, { f: value });
      return;
    }
    this.cells.set(k, { v: value });
  }

  /**
   * セルの値を返す。evaluate=true のときは数式を評価した結果を返す。
   */
  __rawCellValue(r, c, evaluate) {
    const cell = this.cells.get(MockSheet.key(r, c));
    if (!cell) return '';
    if (cell.f !== undefined) {
      if (!evaluate) return cell.f;
      try {
        const result = evaluateFormula(cell.f, this.ss, this);
        if (result && typeof result === 'object' && Array.isArray(result.values)) {
          // 配列を返す数式（QUERY 等）は左上セルの値を返す
          return result.values.length ? result.values[0][0] : '';
        }
        if (result && typeof result === 'object' && Array.isArray(result.values) === false && result.values === undefined && result.r1) {
          return '';
        }
        return result;
      } catch (e) {
        return '#ERROR!';
      }
    }
    return cell.v;
  }

  __formula(r, c) {
    const cell = this.cells.get(MockSheet.key(r, c));
    return cell && cell.f !== undefined ? cell.f : '';
  }

  /** 配列数式（QUERY）の展開結果を返す。選考希望者一覧の検証に使用する。 */
  __expandArrayFormula(r, c) {
    const formula = this.__formula(r, c);
    if (!formula) return [];
    const result = evaluateFormula(formula, this.ss, this);
    if (result && Array.isArray(result.values)) return result.values;
    return [[result]];
  }

  // ---- Apps Script 互換 API ----
  getName() { return this.name; }
  setName(name) { this.name = name; return this; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }

  getLastRow() {
    let last = 0;
    for (const [k, cell] of this.cells.entries()) {
      const value = cell.f !== undefined ? cell.f : cell.v;
      if (value === '' || value === null || value === undefined) continue;
      const r = parseInt(k.split(':')[0], 10);
      if (r > last) last = r;
    }
    return last;
  }

  getLastColumn() {
    let last = 0;
    for (const [k, cell] of this.cells.entries()) {
      const value = cell.f !== undefined ? cell.f : cell.v;
      if (value === '' || value === null || value === undefined) continue;
      const c = parseInt(k.split(':')[1], 10);
      if (c > last) last = c;
    }
    return last;
  }

  getRange(a1OrRow, col, numRows, numCols) {
    if (typeof a1OrRow === 'string') return MockRange.fromA1(this, a1OrRow);
    return new MockRange(this, a1OrRow, col, numRows || 1, numCols || 1);
  }

  appendRow(values) {
    const row = this.getLastRow() + 1;
    values.forEach((v, i) => this.__setCell(row, i + 1, v));
    if (row > this.maxRows) this.maxRows = row;
    return this;
  }

  deleteRow(rowPosition) {
    const last = Math.max(this.getLastRow(), this.maxRows);
    const next = new Map();
    for (const [k, cell] of this.cells.entries()) {
      const [r, c] = k.split(':').map(Number);
      if (r === rowPosition) continue;
      const nr = r > rowPosition ? r - 1 : r;
      next.set(MockSheet.key(nr, c), cell);
    }
    this.cells = next;
    this.maxRows = Math.max(1, this.maxRows - 1);
    void last;
    return this;
  }

  /** 指定行の後ろに行を挿入する（既存データは下へシフトする） */
  insertRowsAfter(afterPosition, howMany) {
    const shift = new Map();
    for (const [k, cell] of this.cells.entries()) {
      const [r, c] = k.split(':').map(Number);
      const nr = r > afterPosition ? r + howMany : r;
      shift.set(MockSheet.key(nr, c), cell);
    }
    this.cells = shift;
    this.maxRows += howMany;
    return this;
  }

  clear() { this.cells = new Map(); return this; }
  clearFormats() { this.numberFormats = new Map(); return this; }
  clearContents() { this.cells = new Map(); return this; }
  setFrozenRows(n) { this.frozenRows = n; return this; }
  getFrozenRows() { return this.frozenRows; }
  setColumnWidth(col, width) { this.columnWidths.set(col, width); return this; }
  getColumnWidth(col) { return this.columnWidths.get(col) || 100; }
  hideSheet() { this.hidden = true; return this; }
  showSheet() { this.hidden = false; return this; }
  isSheetHidden() { return this.hidden; }
  protect() {
    const protection = {
      description: '',
      warningOnly: false,
      setDescription(d) { this.description = d; return this; },
      setWarningOnly(b) { this.warningOnly = b; return this; },
      getDescription() { return this.description; },
      remove: () => { this.protections = this.protections.filter((p) => p !== protection); }
    };
    this.protections.push(protection);
    return protection;
  }
  getProtections() { return this.protections.slice(); }
  autoResizeColumn() { return this; }
  setTabColor() { return this; }
}

class MockRange {
  constructor(sheet, row, col, numRows, numCols) {
    this.sheet = sheet;
    this.row = row;
    this.col = col;
    this.numRows = numRows;
    this.numCols = numCols;
  }

  static fromA1(sheet, a1) {
    const parse = (token) => {
      const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(token);
      if (!m) throw new Error('モックが解釈できない A1 表記です: ' + a1);
      let c = 0;
      for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
      return { r: parseInt(m[2], 10), c };
    };
    const parts = a1.split(':');
    const start = parse(parts[0]);
    const end = parts[1] ? parse(parts[1]) : start;
    return new MockRange(sheet, start.r, start.c, end.r - start.r + 1, end.c - start.c + 1);
  }

  getRow() { return this.row; }
  getColumn() { return this.col; }
  getNumRows() { return this.numRows; }
  getNumColumns() { return this.numCols; }
  getA1Notation() { return 'R' + this.row + 'C' + this.col; }

  setValues(values) {
    if (values.length !== this.numRows) {
      throw new Error('setValues: 行数が範囲と一致しません（範囲 ' + this.numRows + ' / 値 ' + values.length + '）');
    }
    values.forEach((row, ri) => {
      if (row.length !== this.numCols) {
        throw new Error('setValues: 列数が範囲と一致しません（範囲 ' + this.numCols + ' / 値 ' + row.length + '）');
      }
      row.forEach((v, ci) => this.sheet.__setCell(this.row + ri, this.col + ci, v));
    });
    if (this.row + this.numRows - 1 > this.sheet.maxRows) this.sheet.maxRows = this.row + this.numRows - 1;
    return this;
  }

  setValue(value) {
    this.sheet.__setCell(this.row, this.col, value);
    return this;
  }

  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const row = [];
      for (let c = 0; c < this.numCols; c++) row.push(this.sheet.__rawCellValue(this.row + r, this.col + c, true));
      out.push(row);
    }
    return out;
  }

  getValue() { return this.sheet.__rawCellValue(this.row, this.col, true); }
  getDisplayValue() { return String(this.getValue()); }
  setFormula(formula) { this.sheet.__setCell(this.row, this.col, formula); return this; }
  getFormula() { return this.sheet.__formula(this.row, this.col); }

  setNumberFormat(format) {
    for (let r = 0; r < this.numRows; r++) {
      for (let c = 0; c < this.numCols; c++) {
        this.sheet.numberFormats.set(MockSheet.key(this.row + r, this.col + c), format);
      }
    }
    return this;
  }
  getNumberFormat() { return this.sheet.numberFormats.get(MockSheet.key(this.row, this.col)) || ''; }

  setDataValidation(rule) {
    for (let r = 0; r < this.numRows; r++) {
      this.sheet.dataValidations.set(MockSheet.key(this.row + r, this.col), rule);
    }
    return this;
  }
  getDataValidation() { return this.sheet.dataValidations.get(MockSheet.key(this.row, this.col)) || null; }

  // 書式系はテスト対象外のためチェーンのみ維持する
  setFontWeight() { return this; }
  setFontSize() { return this; }
  setFontColor() { return this; }
  setBackground() { return this; }
  setWrap() { return this; }
  setVerticalAlignment() { return this; }
  setHorizontalAlignment() { return this; }
  setBorder() { return this; }
  merge() { return this; }
}

class MockSpreadsheet {
  constructor(id) {
    this.id = id;
    this.sheets = [];
    this.timeZone = 'Etc/GMT';
  }
  getId() { return this.id; }
  getSheets() { return this.sheets.slice(); }
  getSheetByName(name) { return this.sheets.find((s) => s.name === name) || null; }
  insertSheet(name) {
    if (this.getSheetByName(name)) throw new Error('シートが既に存在します: ' + name);
    const sheet = new MockSheet(name, this);
    this.sheets.push(sheet);
    return sheet;
  }
  deleteSheet(sheet) {
    this.sheets = this.sheets.filter((s) => s !== sheet);
  }
  setSpreadsheetTimeZone(tz) { this.timeZone = tz; return this; }
  getSpreadsheetTimeZone() { return this.timeZone; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; }
}

/**
 * Apps Script のグローバルサービス群を組み立てる。
 * @param {!Object} options
 * @return {!Object} VM に渡すグローバルオブジェクト
 */
function createGasEnvironment(options) {
  const opts = options || {};
  const store = {
    properties: Object.assign({}, opts.properties || {}),
    spreadsheets: new Map(),
    logs: [],
    lock: { canLock: true, acquired: 0, released: 0 },
    flushCount: 0,
    htmlCalls: []
  };

  if (opts.spreadsheetId) {
    store.spreadsheets.set(opts.spreadsheetId, new MockSpreadsheet(opts.spreadsheetId));
  }

  const PropertiesService = {
    getScriptProperties() {
      return {
        getProperties() { return Object.assign({}, store.properties); },
        getProperty(k) { return Object.prototype.hasOwnProperty.call(store.properties, k) ? store.properties[k] : null; },
        setProperty(k, v) { store.properties[k] = String(v); return this; },
        setProperties(obj) { Object.keys(obj).forEach((k) => { store.properties[k] = String(obj[k]); }); return this; },
        deleteProperty(k) { delete store.properties[k]; return this; },
        deleteAllProperties() { store.properties = {}; return this; }
      };
    },
    getUserProperties() { return PropertiesService.getScriptProperties(); }
  };

  const SpreadsheetApp = {
    openById(id) {
      const ss = store.spreadsheets.get(id);
      if (!ss) throw new Error('Requested entity was not found. (mock: unknown spreadsheet id)');
      return ss;
    },
    getActiveSpreadsheet() { return null; },
    ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
    flush() { store.flushCount++; },
    newDataValidation() {
      const rule = { type: null, values: [], allowInvalid: true };
      const builder = {
        requireValueInList(values, showDropdown) {
          rule.type = 'VALUE_IN_LIST';
          rule.values = values.slice();
          rule.showDropdown = showDropdown !== false;
          return builder;
        },
        setAllowInvalid(b) { rule.allowInvalid = b; return builder; },
        setHelpText(t) { rule.helpText = t; return builder; },
        build() { return rule; }
      };
      return builder;
    }
  };

  const LockService = {
    getScriptLock() {
      return {
        tryLock(timeout) {
          void timeout;
          if (!store.lock.canLock) return false;
          store.lock.acquired++;
          return true;
        },
        waitLock(timeout) {
          if (!this.tryLock(timeout)) throw new Error('Could not obtain lock');
        },
        releaseLock() { store.lock.released++; },
        hasLock() { return store.lock.acquired > store.lock.released; }
      };
    },
    getDocumentLock() { return LockService.getScriptLock(); }
  };

  const Utilities = {
    getUuid() {
      return require('crypto').randomUUID();
    },
    formatDate(date, timeZone, format) {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: false
      }).formatToParts(date).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
      const hour = parts.hour === '24' ? '00' : parts.hour;
      return String(format)
        .replace(/yyyy/g, parts.year)
        .replace(/MM/g, parts.month)
        .replace(/dd/g, parts.day)
        .replace(/HH/g, hour)
        .replace(/mm/g, parts.minute)
        .replace(/ss/g, parts.second);
    },
    sleep() { /* noop */ }
  };

  const Logger = {
    log(message) { store.logs.push(String(message)); }
  };

  const htmlOutput = (file) => {
    const output = {
      __file: file,
      title: '',
      metaTags: [],
      xFrameOptionsMode: null,
      setTitle(t) { this.title = t; return this; },
      addMetaTag(name, content) { this.metaTags.push({ name, content }); return this; },
      setXFrameOptionsMode(mode) { this.xFrameOptionsMode = mode; return this; },
      setSandboxMode() { return this; },
      getContent() { return '<!-- mock content of ' + file + ' -->'; }
    };
    return output;
  };

  const HtmlService = {
    createTemplateFromFile(file) {
      store.htmlCalls.push({ type: 'template', file });
      const template = {
        __file: file,
        evaluate() { return htmlOutput(file); }
      };
      return template;
    },
    createHtmlOutputFromFile(file) {
      store.htmlCalls.push({ type: 'output', file });
      return htmlOutput(file);
    },
    createHtmlOutput(content) {
      const out = htmlOutput('inline');
      out.getContent = () => content;
      return out;
    },
    XFrameOptionsMode: { DEFAULT: 'DEFAULT', ALLOWALL: 'ALLOWALL' }
  };

  const Session = {
    getActiveUser() { return { getEmail() { return ''; } }; },
    getScriptTimeZone() { return 'Asia/Tokyo'; }
  };

  const CacheService = {
    getScriptCache() {
      const cache = new Map();
      return {
        get(k) { return cache.has(k) ? cache.get(k) : null; },
        put(k, v) { cache.set(k, v); },
        remove(k) { cache.delete(k); }
      };
    }
  };

  return {
    globals: {
      PropertiesService, SpreadsheetApp, LockService, Utilities, Logger,
      HtmlService, Session, CacheService, console
    },
    store,
    createSpreadsheet(id) {
      const ss = new MockSpreadsheet(id);
      store.spreadsheets.set(id, ss);
      return ss;
    }
  };
}

module.exports = { createGasEnvironment, MockSpreadsheet, MockSheet, MockRange };
