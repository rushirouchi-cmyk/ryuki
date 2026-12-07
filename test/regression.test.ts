/**
 * 実CSVでの回帰テスト（旧版 prototype/test.js の期待値）。
 * 実データは個人情報を含むためリポジトリに入れない。
 * KPI_FIXTURE_DIR に実CSV（Indeed日次・費用レポート）を置いたフォルダを指定したときだけ実行する。
 *   KPI_FIXTURE_DIR=/path/to/csv npm test
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { IngestStore } from '../src/ingest/store.js';
import { total } from '../src/metrics/ad.js';

const DIR = process.env.KPI_FIXTURE_DIR;

describe.runIf(!!DIR)('実CSV（旧版 test.js の期待値）', () => {
  it('Indeed日次の合計（日次＋費用レポート）', () => {
    const s = new IngestStore();
    for (const f of fs.readdirSync(DIR!).filter(f => f.endsWith('.csv'))) {
      s.ingest(f, fs.readFileSync(path.join(DIR!, f), 'utf8'));
    }
    const t = total([...s.indeedDaily.values()]);
    expect({ imp: t.imp, clk: t.clk, app: t.app, cost: t.cost }).toEqual({ imp: 21019, clk: 1884, app: 31, cost: 42000 });
  });
});
