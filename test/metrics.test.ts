import { describe, expect, it } from 'vitest';
import { byOwner, channelOf, channelRows, feeRate, hrMetrics, OWNER_OTHER, rates } from '../src/metrics/index.js';

// 架空のデータ
const C = [
  { 候補者ID: '1', 担当者: 'CA-A', 流入元: 'indeed', 初回面談日: '2026/11/25' },
  { 候補者ID: '9', 担当者: 'CA-A', 流入元: 'ビズリーチ', 初回面談日: '2026/11/20' },
  { 候補者ID: '5', 担当者: 'CA-B', 流入元: '', 初回面談日: '2026/10/02' },
];
const S = [
  { 候補者ID: '9', 推薦日: '2026/11/06', 初回面接日: '2026/11/25', 内定日: '', 承諾日: '', 入社日: '', '提示年収(万円)': '', '手数料率(空欄は標準)': '' },
  { 候補者ID: '5', 推薦日: '2026/10/05', 初回面接日: '2026/10/12', 内定日: '2026/10/30', 承諾日: '2026/11/01', 入社日: '2026/11/01', '提示年収(万円)': '500', '手数料率(空欄は標準)': '' },
  { 候補者ID: '9', 推薦日: '', 初回面接日: '', 内定日: '', 承諾日: '', 入社日: '2026/11/15', '提示年収(万円)': '600', '手数料率(空欄は標準)': '30%' },
];

describe('hrMetrics', () => {
  it('旧版 test.js のHRケースと同じ結果', () => {
    const r = hrMetrics(C.slice(0, 2), S.slice(0, 1), '2026-11');
    expect(r).toMatchObject({ meet: 2, rec1: 1, recRate: 0.5, recCount: 1, passed: 1, passRate: 1, itv: 1, offers: 0, offerRate: 0, joins: 0, sales: 0, hasMeetCols: false, meetRate: null });
  });
  it('売上：手数料率の空欄は標準35%、30%表記も読む', () => {
    const r = hrMetrics(C, S, '2026-11');
    expect(r.joins).toBe(2);
    expect(r.sales).toBeCloseTo(500 * 0.35 + 600 * 0.3);
    expect(r.stdUsed).toBe(1);
  });
  it('内定率の分母を推薦件数に切替', () => {
    const r = hrMetrics(C, S, '2026-10', { offerDenom: 'rec' });
    expect(r).toMatchObject({ offerBase: 1, offerRate: 1 });
  });
  it('着座率は「着座」の完全一致（不着座は数えない）', () => {
    const cs = [
      { 候補者ID: '1', 面談日程確定日: '2026/11/01', 面談結果: '着座' },
      { 候補者ID: '2', 面談日程確定日: '2026/11/02', 面談結果: '不着座' },
      { 候補者ID: '3', 面談日程確定日: '2026/11/03', 面談結果: '日程変更' },
      { 候補者ID: '4', 面談日程確定日: '2026/11/04', 面談結果: '' },
    ];
    expect(hrMetrics(cs, [], '2026-11').meetRate).toBe(0.25);
  });
  it('feeRate', () => {
    expect(feeRate('35')).toBe(0.35);
    expect(feeRate('0.3')).toBe(0.3);
    expect(feeRate('')).toBeNull();
  });
});

describe('byOwner', () => {
  it('一覧にない担当者は「担当未設定・他」', () => {
    const rows = byOwner(C, S, '2026-11', {}, ['CA-A']);
    expect(rows.map(r => r.owner)).toEqual(['CA-A', OWNER_OTHER]);
    expect(rows[1].joins).toBe(1);
  });
});

describe('channel', () => {
  it('流入元の寄せ方', () => {
    expect(channelOf('Indeed経由')).toBe('Indeed');
    expect(channelOf('エアワーク')).toBe('Airワーク');
    expect(channelOf('OW')).toBe('オープンワーク');
    expect(channelOf('知人の紹介')).toBe('リファラル');
    expect(channelOf('')).toBe('未設定');
    expect(channelOf('Wantedly')).toBe('その他');
  });
  it('率方式と実費方式、当月と累計、未設定を隠さない', () => {
    const rows = channelRows(C, S, '2026-11', '2026-10', {},
      (ch, m) => (ch === 'Indeed' && m === '2026-11' ? 30000 : 0),
      ch => (ch === 'ビズリーチ' ? 0.6 : null));
    const biz = rows.find(r => r.ch === 'ビズリーチ')!;
    expect(biz.cur.salesYen).toBe(1800000);
    expect(biz.cur.cost).toBeCloseTo(720000);
    expect(biz.cur.grossRate).toBeCloseTo(0.6);
    expect(rows.find(r => r.ch === 'Indeed')!.cur.gross).toBe(-30000);
    const none = rows.find(r => r.ch === '未設定')!;
    expect(none.cur.joins).toBe(1);
    expect(none.cum.meet).toBe(1);
  });
});

describe('rates', () => {
  it('分母0は null', () => {
    expect(rates({ imp: 0, clk: 0, st: 0, app: 0, cost: 0 }).ctr).toBeNull();
    expect(rates({ imp: 100, clk: 10, st: 2, app: 1, cost: 1000 })).toEqual({ ctr: 0.1, asr: 0.2, ar: 0.1, cpc: 100, cpa: 1000 });
  });
});
