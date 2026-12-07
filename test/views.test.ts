import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { runChecks } from '../src/ingest/checks';
import { sha256 } from '../src/ingest/sha256';
import { IngestStore } from '../src/ingest/store';
import { airPeriodReport, clientRows, indeedJobRows, monthOptions, weekly } from '../src/views/ads';

// 架空のデータ
const DAILY = '日付,表示回数,クリック数,応募開始数,応募数,費用\n2026/11/29,100,10,2,1,1000\n2026/11/30,100,10,2,1,1000\n2026/12/01,50,5,1,0,500\n';
const JOBS = '企業名,求人,参照番号,表示回数,クリック数,応募開始数,応募数,費用,都道府県\nA社,施工管理,1,150,15,3,1,1500,東京都\nB社,営業,2,50,5,1,1,500,大阪府\n';
const APPS = '名前,メールアドレス,職種名,日付,勤務地\n架空1,a1@example.invalid,施工管理,2026/11/29,東京都千代田区\n';
const ADS = '広告番号,キャンペーン名,表示回数,クリック数,応募開始数,応募数,費用\n1,C1,10,1,0,0,100\n2,C2,30,3,1,1,300\n';

const store = () => {
  const s = new IngestStore();
  s.ingest('daily.csv', DAILY);
  s.ingest('jobs_20261101_20261130.csv', JOBS);
  s.ingest('apps.csv', APPS);
  s.ingest('ads.csv', ADS, { from: '2026-11-07', to: '2026-12-07' });
  return s;
};

describe('sha256', () => {
  it('Node の crypto と一致', () => {
    for (const t of ['', 'abc', '日本語,テキスト\n'.repeat(50)]) {
      expect(sha256(t)).toBe(createHash('sha256').update(t, 'utf8').digest('hex'));
    }
  });
});

describe('広告運用ビュー', () => {
  it('週次は月曜始まり、月をまたぐ週は月内の日だけ', () => {
    const w = weekly(store(), 'indeed', '2026-11');
    expect(w.weeks.map(x => [x.key, x.imp])).toEqual([['2026-11-23', 100], ['2026-11-30', 100]]);
    expect(w.total).toMatchObject({ imp: 200, app: 2, cost: 2000, cpa: 1000, ctr: 0.1 });
  });
  it('求人別・クライアント別は費用順、名簿紐付けを数える', () => {
    const jobs = indeedJobRows(store(), '2026-11');
    expect(jobs.map(j => [j.client, j.matched])).toEqual([['A社', 1], ['B社', 0]]);
    expect(clientRows(jobs).map(c => c.key)).toEqual(['A社', 'B社']);
  });
  it('Airワークの期間集計は週次に入れず、期間レポートに出す', () => {
    const s = store();
    expect(weekly(s, 'air', '2026-11').weeks).toEqual([]);
    const r = airPeriodReport(s)!;
    expect(r.period).toBe('2026-11-07〜2026-12-07');
    expect(r.rows[0].key).toBe('C2');
    expect(r.total.cost).toBe(400);
  });
  it('月の選択肢は起点月から', () => {
    expect(monthOptions(store(), '2026-12')).toEqual(['2026-12', '2026-11']);
  });
});

describe('整合チェック', () => {
  it('日次と求人別、名簿と応募数', () => {
    const c = runChecks(store(), '2026-11');
    expect(c.map(x => [x.title, x.level])).toEqual([
      ['Indeed 日次と求人別の合計', 'ok'],
      ['Indeed 応募者名簿と応募数', 'warn'],
      ['応募者→求人の自動紐付け', 'ok'],
    ]);
  });
  it('求人別がない月は警告', () => {
    expect(runChecks(store(), '2026-12')[0]).toMatchObject({ level: 'warn', title: 'Indeed求人別データ未取込' });
  });
  it('何もなければデータ未取込', () => {
    expect(runChecks(new IngestStore(), '2026-11')).toEqual([{ level: 'warn', title: 'データ未取込', detail: 'CSVを取り込んでください。' }]);
  });
});
