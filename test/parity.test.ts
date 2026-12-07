/**
 * 旧版 prototype/core.js と新実装が同じ数字を返すかの確認（架空データ）。
 * 意図して変えた点（着座率の判定、personKey の廃止）は比較から外している。
 */
import fs from 'node:fs';
import vm from 'node:vm';
import Papa from 'papaparse';
import { describe, expect, it } from 'vitest';
import * as ing from '../src/ingest/parsers.js';
import { detect } from '../src/ingest/detect.js';
import type { Row } from '../src/ingest/util.js';
import { byOwner, channelRows, hrMetrics } from '../src/metrics/index.js';

// package.json が type=module なので require できない。CommonJS として評価する
const mod = { exports: {} as any };
vm.runInNewContext(fs.readFileSync(new URL('../prototype/core.js', import.meta.url), 'utf8'), { module: mod });
const OLD = mod.exports;

const daily: Row[] = [{ 日付: '2026/11/01', 表示回数: '1,000', クリック数: '30', 応募開始数: '5', 応募数: '2', 費用: '¥3,000' }, { 日付: '2026-11-01', 表示回数: '10' }, { 日付: '', 表示回数: '9' }];
const jobs: Row[] = [{ 企業名: 'X', 求人: '設備保全\\', 表示回数: '9', 都道府県: '愛知県', 利用金額: '100', 求人タイトル: '生産技術' }, { 企業名: 'X', 求人: '設備 保全', 表示回数: '1', 都道府県: '岐阜県', 求人タイトル: '生産技術' }];
const apps: Row[] = [{ 名前: '架空', メールアドレス: 'q_1@example.invalid', 職種名: '設備保全', 日付: '2026/11/02', 勤務地: '愛知県名古屋市' }, { 名前: '架空2', 電話番号: '0000', 職種名: '営業', 日付: '2026/11/03' }];
const ads: Row[] = [{ 広告番号: '7', キャンペーン名: 'c', 表示回数: '5', 費用: '10', 配信実績あり求人数: '2' }];
const air: Row[] = [{ 応募ID: 'A1', 応募求人ID: 'J1', 応募日時: '2026/11/04 10:00', 職種名: '営業' }, { 応募ID: 'A2', 応募日時: '' }];
const period = { from: '2026-11-01', to: '2026-11-30' };

const C = [
  { 候補者ID: '1', 担当者: 'CA-A', 流入元: 'Indeed', 初回面談日: '2026/11/03' },
  { 候補者ID: '2', 担当者: 'CA-B', 流入元: 'biz', 初回面談日: '2026/11/10' },
  { 候補者ID: '3', 担当者: '', 流入元: '', 初回面談日: '2026/12/01' },
];
const S = [
  { 候補者ID: '1', 推薦日: '2026/11/04', 初回面接日: '2026/11/12', 内定日: '2026/11/20', 承諾日: '2026/11/21', 入社日: '2026/12/01', '提示年収(万円)': '450', '手数料率(空欄は標準)': '' },
  { 候補者ID: '2', 推薦日: '2026/11/11', 初回面接日: '', 内定日: '', 承諾日: '', 入社日: '2026/11/30', '提示年収(万円)': '700', '手数料率(空欄は標準)': '0.4' },
  { 候補者ID: '2', 推薦日: '2026/11/12', 初回面接日: '2026/11/20', 内定日: '', 承諾日: '', 入社日: '', '提示年収(万円)': '', '手数料率(空欄は標準)': '' },
];

describe('旧版との一致', () => {
  it('取り込み', () => {
    expect(ing.indeedDaily(daily)).toEqual(OLD.indeedDaily(daily));
    expect(ing.indeedJobs(jobs, period)).toEqual(OLD.indeedJobs(jobs, period));
    expect(ing.airJobs(jobs, period)).toEqual(OLD.airJobs(jobs, period));
    expect(ing.airAds(ads, 'all', period)).toEqual(OLD.airAds(ads, 'all', period));
    expect(ing.airApplicants(air)).toEqual(OLD.airApplicants(air));
    const oldApps = OLD.indeedApplicants(apps).map(({ personKey, ...a }: Record<string, unknown>) => a);
    expect(ing.indeedApplicants(apps)).toEqual(oldApps);
    const j = ing.indeedJobs(jobs, period);
    expect(ing.matchApplicants(ing.indeedApplicants(apps), j).hit).toBe(OLD.matchApplicants(OLD.indeedApplicants(apps), j).hit);
  });
  it('判定', () => {
    for (const [h, n] of [[['応募ID', '応募求人ID'], 'a'], [['求人タイトル', '利用金額'], 'p/sponsor_x.csv'], [['求人', '参照番号', '表示回数', '応募数'], 'b']] as const) {
      expect(detect([...h], n)).toEqual(OLD.detect([...h], n));
    }
    expect(OLD.parseCSV('﻿a,b\n1,2\n', Papa)).toEqual([{ a: '1', b: '2' }]);
  });
  it('指標', () => {
    for (const m of ['2026-11', '2026-12']) {
      for (const opt of [{}, { offerDenom: 'rec' as const, stdRate: 0.3 }]) {
        expect(hrMetrics(C, S, m, opt)).toEqual(OLD.hrMetrics(C, S, m, opt));
        expect(byOwner(C, S, m, opt)).toEqual(OLD.byOwner(C, S, m, opt));
      }
    }
    const cost = (ch: string) => (ch === 'Indeed' ? 5000 : 0);
    const rate = (ch: string) => (ch === 'ビズリーチ' ? 0.6 : null);
    expect(channelRows(C, S, '2026-12', '2026-11', {}, cost, rate)).toEqual(OLD.channelRows(C, S, '2026-12', '2026-11', {}, cost, rate));
  });
});
