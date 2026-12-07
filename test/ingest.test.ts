import { describe, expect, it } from 'vitest';
import { detect } from '../src/ingest/detect.js';
import { indeedApplicants, indeedDaily, indeedJobs, matchApplicants } from '../src/ingest/parsers.js';
import { IngestStore } from '../src/ingest/store.js';
import { CANDIDATE_COLUMNS, table } from '../src/ingest/sheet.js';
import { num, rangeFromName, weekStart, ymd } from '../src/ingest/util.js';
import { total } from '../src/metrics/ad.js';

// テストデータはすべて架空の値
const DAILY = '﻿日付,表示回数,クリック数,応募開始数,応募数,費用\n2026/11/01,100,10,3,1,"1,000"\n2026/11/02,200,20,4,2,2000\n';
const DAILY_COST = '日付,表示回数,応募開始数,費用\n2026/11/02,200,4,2500\n';
const JOBS = '企業名,求人,参照番号,表示回数,クリック数,応募開始数,応募数,費用,都道府県\nテスト社,施工管理,R1,50,5,1,1,500,東京都\nテスト社,施工管理,R2,30,3,0,0,300,大阪府\n';
const APPS = '名前,メールアドレス,電話番号,職種名,日付,勤務地\n架空 太郎,taro.x_abc@example.invalid,000-0000-0000,施工管理,2026-11-03,大阪府大阪市\n';

describe('util', () => {
  it('日付・数値・週', () => {
    expect(ymd('2026年11月3日')).toBe('2026-11-03');
    expect(ymd('x')).toBe('');
    expect(num('¥1,200円')).toBe(1200);
    expect(weekStart('2026-12-07')).toBe('2026-12-07'); // 月曜
    expect(weekStart('2026-12-06')).toBe('2026-11-30'); // 日曜
    expect(rangeFromName('jobs_20261101_20261130.csv')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });
});

describe('detect', () => {
  it('列名で種別を判定', () => {
    expect(detect(['日付', '表示回数', '応募開始数'], 'a.csv').kind).toBe('indeed_daily');
    expect(detect(['広告番号', 'キャンペーン名'], 'x/organic_a.csv')).toEqual({ kind: 'air_ads', media: 'air', dist: 'organic' });
    expect(detect(['foo'], 'a.csv').kind).toBe('unknown');
  });
});

describe('parsers', () => {
  it('Indeed日次を日付で合算', () => {
    const t = total(indeedDaily([{ 日付: '2026/11/01', 表示回数: '5' }, { 日付: '2026/11/01', 表示回数: '7' }]));
    expect(t.imp).toBe(12);
  });
  it('応募者：メールのサフィックスを除いたローカル部でキー化し、電話番号は残さない', () => {
    const a = indeedApplicants([{ 名前: '架空', メールアドレス: 'abc_x1@example.invalid', 電話番号: '000', 職種名: '営業', 日付: '2026-11-01' }]);
    const b = indeedApplicants([{ 名前: '架空', メールアドレス: 'abc_y2@example.invalid', 職種名: '営業', 日付: '2026-11-01' }]);
    expect(a[0].pkey).toBe(b[0].pkey);
    expect(JSON.stringify(a)).not.toContain('example.invalid');
    expect(Object.keys(a[0])).not.toContain('personKey');
  });
  it('求人タイトル×都道府県で紐付け', () => {
    const jobs = indeedJobs([
      { 企業名: 'A', 求人: '営業', 都道府県: '東京都' },
      { 企業名: 'B', 求人: '営業', 都道府県: '大阪府' },
    ], { from: '2026-11-01', to: '2026-11-30' });
    const r = matchApplicants([{ tkey: '営業', pref: '大阪府' }, { tkey: '経理' }], jobs);
    expect(r.hit).toBe(1);
    expect(r.res[0].job?.client).toBe('B');
  });
});

describe('IngestStore（冪等）', () => {
  it('同じファイルを2回入れても数字が変わらない', () => {
    const s = new IngestStore();
    expect(s.ingest('daily.csv', DAILY).status).toBe('imported');
    expect(s.ingest('daily-copy.csv', DAILY).status).toBe('duplicate');
    expect(total([...s.indeedDaily.values()])).toEqual({ imp: 300, clk: 30, st: 7, app: 3, cost: 3000 });
  });
  it('日次と費用レポートの重なりは日付ごとに大きい方', () => {
    const s = new IngestStore();
    s.ingest('daily.csv', DAILY);
    s.ingest('cost.csv', DAILY_COST);
    expect(s.indeedDaily.get('2026-11-02')?.cost).toBe(2500);
    expect(total([...s.indeedDaily.values()]).imp).toBe(300);
  });
  it('求人別は期間がなければ取り込まない', () => {
    const s = new IngestStore();
    expect(s.ingest('jobs.csv', JOBS).status).toBe('rejected');
    expect(s.ingest('jobs_20261101_20261130.csv', JOBS).status).toBe('imported');
    expect([...s.jobs.values()][0]).toMatchObject({ locs: 2, imp: 80, cost: 800 });
  });
  it('期間が重なる別ファイルでも同じIDは上書き', () => {
    const s = new IngestStore();
    s.ingest('a.csv', APPS);
    s.ingest('b.csv', APPS + '\n');
    expect(s.files.size).toBe(2);
    expect(s.indeedApplicants.size).toBe(1);
  });
  it('判定できないファイルは取り込まない', () => {
    expect(new IngestStore().ingest('x.csv', 'a,b\n1,2\n').status).toBe('rejected');
  });
});

describe('sheet', () => {
  it('許可リストにない列（メモ・現職会社名・氏名）は捨てる', () => {
    const rows = table([
      ['候補者ID', '氏名', '現職会社名', 'メモ', '担当者'],
      ['1', '架空 花子', '架空社', '取り込んではいけない', 'CA-A'],
      ['', '', '', '', ''],
    ], CANDIDATE_COLUMNS);
    expect(rows).toEqual([{ 候補者ID: '1', 担当者: 'CA-A' }]);
  });
});
