'use strict';
/**
 * formula.js
 * テスト用のミニ数式エンジン。
 *
 * 集計ダッシュボード／選考希望者一覧が書き込む数式を、ローカルで実際に評価して
 * 「数式が意図した値を返すか」を検証するために用意している。
 * Google スプレッドシートの完全な再実装ではなく、本アプリが生成する
 * COUNTA / COUNTIF / COUNTIFS / IFERROR / QUERY(単純な select-where-order by) のみを扱う。
 */

class FormulaError extends Error {}

/** 列文字 -> 列番号（A=1） */
function colToNum(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/**
 * 範囲参照文字列を解決して値の 2 次元配列を返す。
 * 例: "'回答一覧'!C2:C" / "回答一覧!A2:S" / "B7"
 */
function resolveRange(ss, ref, currentSheet) {
  let sheetName = null;
  let body = ref;
  const bang = ref.lastIndexOf('!');
  if (bang >= 0) {
    sheetName = ref.slice(0, bang).replace(/^'|'$/g, '').replace(/''/g, "'");
    body = ref.slice(bang + 1);
  }
  const sheet = sheetName ? ss.getSheetByName(sheetName) : currentSheet;
  if (!sheet) throw new FormulaError('#REF! unknown sheet: ' + sheetName);

  const m = body.match(/^\$?([A-Za-z]+)\$?(\d+)?(?::\$?([A-Za-z]+)\$?(\d+)?)?$/);
  if (!m) throw new FormulaError('#REF! bad range: ' + ref);
  const isRange = !!m[3];
  const c1 = colToNum(m[1]);
  const r1 = m[2] ? parseInt(m[2], 10) : 1;
  const c2 = isRange ? colToNum(m[3]) : c1;
  const lastRow = sheet.getLastRow();
  // 開放範囲（例: C2:C）はシートの最終行までを対象にする。
  // 最終行が開始行より小さい場合は空範囲（0 件）として扱う。
  const r2 = m[4] ? parseInt(m[4], 10) : (isRange ? lastRow : r1);

  const values = [];
  for (let r = r1; r <= r2; r++) {
    const row = [];
    for (let c = c1; c <= c2; c++) row.push(sheet.__rawCellValue(r, c, true));
    values.push(row);
  }
  return { sheet, r1, c1, r2, c2, values, isRange };
}

/** 値の平坦化 */
function flat(range) {
  return range.values.reduce((acc, row) => acc.concat(row), []);
}

function isBlank(v) {
  return v === '' || v === null || v === undefined;
}

/** COUNTIF 系の条件一致（本アプリは完全一致の文字列条件のみ使用） */
function matches(value, criterion) {
  const a = value instanceof Date ? value.toISOString() : String(value === null || value === undefined ? '' : value);
  const b = String(criterion === null || criterion === undefined ? '' : criterion);
  return a === b;
}

/**
 * 数式を評価する。
 * @param {string} formula "=" から始まる数式
 * @param {!Object} ss スプレッドシートモック
 * @param {!Object} sheet 数式が置かれているシート
 * @return {*}
 */
function evaluateFormula(formula, ss, sheet) {
  const src = String(formula).replace(/^=/, '');
  const parser = new Parser(src, ss, sheet);
  const value = parser.parseExpression();
  parser.skipSpace();
  if (!parser.eof()) throw new FormulaError('#ERROR! unparsed: ' + src.slice(parser.pos));
  return value;
}

class Parser {
  constructor(src, ss, sheet) {
    this.src = src;
    this.pos = 0;
    this.ss = ss;
    this.sheet = sheet;
  }
  eof() { return this.pos >= this.src.length; }
  peek() { return this.src[this.pos]; }
  skipSpace() { while (!this.eof() && /\s/.test(this.peek())) this.pos++; }

  parseExpression() {
    let left = this.parseTerm();
    for (;;) {
      this.skipSpace();
      const op = this.peek();
      if (op !== '+' && op !== '-' && op !== '*' && op !== '/') return left;
      this.pos++;
      const right = this.parseTerm();
      const a = Number(left) || 0;
      const b = Number(right) || 0;
      if (op === '+') left = a + b;
      else if (op === '-') left = a - b;
      else if (op === '*') left = a * b;
      else {
        if (b === 0) throw new FormulaError('#DIV/0!');
        left = a / b;
      }
    }
  }

  parseTerm() {
    this.skipSpace();
    const ch = this.peek();
    if (ch === '"') return this.parseString();
    if (ch === '(') {
      this.pos++;
      const v = this.parseExpression();
      this.skipSpace();
      this.expect(')');
      return v;
    }
    if (/[0-9.]/.test(ch)) return this.parseNumber();
    if (ch === "'" || /[A-Za-z$_぀-ヿ一-鿿]/.test(ch)) return this.parseIdentifier();
    throw new FormulaError('#ERROR! unexpected char: ' + ch);
  }

  expect(ch) {
    if (this.peek() !== ch) throw new FormulaError('#ERROR! expected ' + ch + ' at ' + this.pos);
    this.pos++;
  }

  parseString() {
    this.pos++; // opening quote
    let out = '';
    while (!this.eof()) {
      const ch = this.src[this.pos++];
      if (ch === '"') {
        if (this.peek() === '"') { out += '"'; this.pos++; continue; }
        return out;
      }
      out += ch;
    }
    throw new FormulaError('#ERROR! unterminated string');
  }

  parseNumber() {
    const m = /^[0-9]*\.?[0-9]+/.exec(this.src.slice(this.pos));
    this.pos += m[0].length;
    return parseFloat(m[0]);
  }

  /** 関数呼び出し、または範囲／セル参照 */
  parseIdentifier() {
    const start = this.pos;
    // シート名付き参照のクォートを含めて読み進める
    if (this.peek() === "'") {
      this.pos++;
      while (!this.eof() && this.src[this.pos] !== "'") this.pos++;
      this.pos++; // closing quote
    }
    while (!this.eof() && /[A-Za-z0-9$_:!.぀-ヿ一-鿿＀-￯]/.test(this.src[this.pos])) this.pos++;
    const token = this.src.slice(start, this.pos);
    this.skipSpace();

    if (this.peek() === '(') {
      this.pos++;
      const args = this.parseArgs(token.toUpperCase());
      return this.callFunction(token.toUpperCase(), args);
    }
    // 参照（単一セル参照のみスカラー値として返す）
    const range = resolveRange(this.ss, token, this.sheet);
    if (!range.isRange) return range.values.length ? range.values[0][0] : '';
    return range;
  }

  /**
   * 引数を読み取る。IFERROR は第 1 引数のエラーを捕まえる必要があるため、
   * 引数のソース文字列も併せて保持する。
   */
  parseArgs(funcName) {
    const args = [];
    this.skipSpace();
    if (this.peek() === ')') { this.pos++; return args; }
    for (;;) {
      this.skipSpace();
      const startPos = this.pos;
      let value, error = null;
      try {
        value = this.parseExpressionForArg();
      } catch (e) {
        if (!(e instanceof FormulaError)) throw e;
        error = e;
        this.skipToArgEnd();
        value = undefined;
      }
      args.push({ value, error, src: this.src.slice(startPos, this.pos) });
      this.skipSpace();
      if (this.peek() === ',') { this.pos++; continue; }
      this.expect(')');
      return args;
    }
  }

  parseExpressionForArg() {
    return this.parseExpression();
  }

  /** エラー発生時、次の引数区切りまでスキップする */
  skipToArgEnd() {
    let depth = 0;
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === '(') depth++;
      if (ch === ')') { if (depth === 0) return; depth--; }
      if (ch === ',' && depth === 0) return;
      if (ch === '"') { this.parseString(); continue; }
      this.pos++;
    }
  }

  callFunction(name, args) {
    const val = (i) => {
      const a = args[i];
      if (!a) throw new FormulaError('#N/A missing arg ' + i + ' for ' + name);
      if (a.error) throw a.error;
      return a.value;
    };

    switch (name) {
      case 'COUNTA':
        return flat(val(0)).filter((v) => !isBlank(v)).length;

      case 'COUNTIF': {
        const range = val(0);
        const crit = val(1);
        return flat(range).filter((v) => matches(v, crit)).length;
      }

      case 'COUNTIFS': {
        const pairs = [];
        for (let i = 0; i < args.length; i += 2) pairs.push([val(i), val(i + 1)]);
        const base = flat(pairs[0][0]);
        let count = 0;
        for (let row = 0; row < base.length; row++) {
          let ok = true;
          for (const [range, crit] of pairs) {
            const values = flat(range);
            if (!matches(values[row], crit)) { ok = false; break; }
          }
          if (ok) count++;
        }
        return count;
      }

      case 'IFERROR': {
        const first = args[0];
        if (first.error) return val(1);
        return first.value;
      }

      case 'QUERY':
        return runQuery(val(0), String(val(1)), args[2] ? Number(val(2)) : 0);

      default:
        throw new FormulaError('#NAME? unsupported function: ' + name);
    }
  }
}

/**
 * QUERY の限定サブセット実装。
 * 対応: select <col,...> [where <col> = '<str>'] [order by <col> (asc|desc)]
 */
function runQuery(range, query, headers) {
  const m = /^\s*select\s+(.+?)(?:\s+where\s+(.+?))?(?:\s+order\s+by\s+(.+?))?\s*$/i.exec(query);
  if (!m) throw new FormulaError('#VALUE! unsupported query: ' + query);
  const selectCols = m[1].split(',').map((s) => s.trim());
  const where = m[2] ? m[2].trim() : null;
  const orderBy = m[3] ? m[3].trim() : null;

  const colIndex = (letter) => colToNum(letter) - range.c1;
  let rows = range.values.slice(headers || 0);

  // 完全な空行は対象外（スプレッドシートの挙動に合わせる）
  rows = rows.filter((row) => row.some((v) => !isBlank(v)));

  if (where) {
    const w = /^([A-Za-z]+)\s*=\s*'(.*)'$/.exec(where);
    if (!w) throw new FormulaError('#VALUE! unsupported where: ' + where);
    const idx = colIndex(w[1]);
    rows = rows.filter((row) => matches(row[idx], w[2]));
  }

  if (orderBy) {
    const o = /^([A-Za-z]+)(?:\s+(asc|desc))?$/i.exec(orderBy);
    if (!o) throw new FormulaError('#VALUE! unsupported order by: ' + orderBy);
    const idx = colIndex(o[1]);
    const dir = (o[2] || 'asc').toLowerCase() === 'desc' ? -1 : 1;
    rows = rows.slice().sort((a, b) => {
      const av = a[idx] instanceof Date ? a[idx].getTime() : a[idx];
      const bv = b[idx] instanceof Date ? b[idx].getTime() : b[idx];
      if (av === bv) return 0;
      return (av > bv ? 1 : -1) * dir;
    });
  }

  if (!rows.length) throw new FormulaError('#N/A no data');

  return { values: rows.map((row) => selectCols.map((letter) => row[colIndex(letter)])) };
}

module.exports = { evaluateFormula, FormulaError, colToNum, resolveRange };
