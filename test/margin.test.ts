import { describe, expect, it } from 'vitest';
import { channelRows } from '../src/metrics/channel';
import { costBasis, costInputFor, makeCostFn, makeRateFn, rateFor, type CostInputEntry, type MarginRateEntry } from '../src/metrics/margin';
import { diffDraft, draftErrors, draftOf, fromLog, migrateV1, type ChangeEntry } from '../src/ui/settings';
import type { Row } from '../src/ingest/util';

const by = 'テスト', at = '2026-12-01T10:00:00+09:00';
const r = (channel: string, month: string | null, rate: number | null): MarginRateEntry => ({ channel, month, rate, changedBy: by, changedAt: at });
const c = (channel: string, month: string, amount: number | null): CostInputEntry => ({ channel, month, amount, changedBy: by, changedAt: at });
const DEF = { 'ビズリーチ': 0.6 };

describe('粗利率の選び方', () => {
  it('月別 → 標準 → 既定値の順', () => {
    expect(rateFor('ビズリーチ', '2026-11', [], DEF)).toEqual({ rate: 0.6, basis: 'default' });
    const es = [r('ビズリーチ', null, 0.5), r('ビズリーチ', '2026-12', 0.4)];
    expect(rateFor('ビズリーチ', '2026-11', es, DEF)).toEqual({ rate: 0.5, basis: 'standard' });
    expect(rateFor('ビズリーチ', '2026-12', es, DEF)).toEqual({ rate: 0.4, basis: 'month' });
  });
  it('同じ媒体・月は最後の行が効く。月の null は上書きを外す、標準の null は率なし', () => {
    const es = [r('ビズリーチ', '2026-12', 0.4), r('ビズリーチ', '2026-12', null)];
    expect(rateFor('ビズリーチ', '2026-12', es, DEF)?.basis).toBe('default');
    expect(rateFor('ビズリーチ', '2026-12', [...es, r('ビズリーチ', null, null)], DEF)).toBeNull();
    // 標準がなくても月の上書きは効く
    expect(rateFor('ビズリーチ', '2026-12', [r('ビズリーチ', null, null), r('ビズリーチ', '2026-12', 0.3)], DEF)?.rate).toBe(0.3);
  });
  it('Indeed・Airワークには率を使わない', () => {
    const f = makeRateFn([r('Indeed', null, 0.5)], { Indeed: 0.5 });
    expect(f('Indeed', '2026-11')).toBeNull();
  });
});

describe('コスト', () => {
  const ad = (ch: string) => (ch === 'Indeed' ? 1000 : 0);
  it('率がなければ実費入力、広告媒体は広告費', () => {
    const f = makeCostFn([c('ビズリーチ', '2026-11', 5000), c('ビズリーチ', '2026-11', 7000)], ad);
    expect(f('ビズリーチ', '2026-11')).toBe(7000);
    expect(f('ビズリーチ', '2026-12')).toBe(0);
    expect(f('Indeed', '2026-11')).toBe(1000);
    expect(costInputFor('ビズリーチ', '2026-11', [c('ビズリーチ', '2026-11', 1), c('ビズリーチ', '2026-11', null)])).toBeNull();
  });
  it('表示用の出し方', () => {
    const rs = [r('ビズリーチ', null, null), r('ビズリーチ', '2026-12', 0.5)];
    const cs = [c('ビズリーチ', '2026-11', 100)];
    expect(costBasis('Indeed', '2026-11', rs, cs, DEF)).toBe('広告費');
    expect(costBasis('ビズリーチ', '2026-11', rs, cs, DEF)).toBe('実費（入力）');
    expect(costBasis('ビズリーチ', '2026-12', rs, cs, DEF)).toBe('率（月別）');
    expect(costBasis('ビズリーチ', '2027-01', rs, cs, DEF)).toBe('実費（未入力）');
    expect(costBasis('オープンワーク', '2026-11', [], [], { 'オープンワーク': 0.7 })).toBe('率（標準）');
  });
  it('流入元別の粗利に月別の率と実費が入る', () => {
    // 架空：ビズリーチ経由で 11月・12月に各1人入社（年収500万・料率35%＝175万）
    const cands: Row[] = [
      { '候補者ID': 'X1', '流入元': 'ビズリーチ', '担当CA': 'A', '初回面談日': '2026-11-01' },
      { '候補者ID': 'X2', '流入元': 'ビズリーチ', '担当CA': 'A', '初回面談日': '2026-11-02' },
    ];
    const sel: Row[] = [
      { '候補者ID': 'X1', '企業名': 'K', 'ステージ': '入社', '入社日': '2026-11-20', '提示年収(万円)': '500', '手数料率(空欄は標準)': '35%' },
      { '候補者ID': 'X2', '企業名': 'K', 'ステージ': '入社', '入社日': '2026-12-20', '提示年収(万円)': '500', '手数料率(空欄は標準)': '35%' },
    ];
    const rates = [r('ビズリーチ', null, null), r('ビズリーチ', '2026-12', 0.6)];
    const rows = channelRows(cands, sel, '2026-12', '2026-11', { stdRate: 0.35, offerDenom: 'interview' },
      makeCostFn([c('ビズリーチ', '2026-11', 1000000)], () => 0), makeRateFn(rates, DEF));
    const b = rows.find(x => x.ch === 'ビズリーチ')!;
    expect(b.cur.salesYen).toBe(1750000);
    expect(b.cur.cost).toBeCloseTo(700000);        // 12月：率 60% → 175万×0.4
    expect(b.cum.cost).toBeCloseTo(1700000);       // 11月の実費100万＋12月70万
    expect(b.cum.gross).toBeCloseTo(1800000);
  });
});

describe('設定の変更履歴', () => {
  const months = ['2026-11', '2026-12'];
  const chs = ['ビズリーチ'];
  it('下書きとの差だけを追記し、今の値は履歴から組み立てる', () => {
    let log: ChangeEntry[] = [];
    let s = fromLog(log);
    expect(s.stdRate).toBe(0.35);
    const d = draftOf(s, chs, months);
    expect(d['rate\tビズリーチ\t']).toBe('60');
    expect(diffDraft(s, d, by, at)).toEqual([]);
    const es = diffDraft(s, { ...d, stdRate: '30', 'rate\tビズリーチ\t2026-12': '55', 'cost\tビズリーチ\t2026-11': '¥120,000' }, by, at);
    expect(es.map(e => [e.item, e.before, e.after])).toEqual([['stdRate', 0.35, 0.3], ['costInput', null, 120000], ['marginRate', null, 0.55]]);
    log = [...log, ...es];
    s = fromLog(log);
    expect(s.stdRate).toBe(0.3);
    expect(rateFor('ビズリーチ', '2026-12', s.rates, DEF)?.rate).toBe(0.55);
    expect(costInputFor('ビズリーチ', '2026-11', s.costs)).toBe(120000);
    // 標準を空欄＝率を使わない。変更前は既定値
    const es2 = diffDraft(s, { ...draftOf(s, chs, months), 'rate\tビズリーチ\t': '' }, by, at);
    expect(es2).toMatchObject([{ item: 'marginRate', month: null, before: 0.6, after: null }]);
    s = fromLog([...log, ...es2]);
    expect(rateFor('ビズリーチ', '2026-11', s.rates, DEF)).toBeNull();
    expect(s.log).toHaveLength(4);
  });
  it('入力の誤り', () => {
    expect(draftErrors({ stdRate: '', 'rate\tビズリーチ\t': '120', 'cost\tビズリーチ\t2026-11': 'abc', 'rate\tビズリーチ\t2026-12': '' }))
      .toEqual({ stdRate: '空にはできません', 'rate\tビズリーチ\t': '0〜100で入力してください', 'cost\tビズリーチ\t2026-11': '数字で入力してください' });
  });
  it('旧形式（v1）を履歴に移す。既定値と同じものは移さない', () => {
    const m = migrateV1({ stdRate: 0.3, offerDenom: 'interview', marginRates: { 'ビズリーチ': 0.6, 'オープンワーク': 0.65 } }, at);
    expect(m.map(e => [e.item, e.channel, e.after])).toEqual([['stdRate', undefined, 0.3], ['marginRate', 'オープンワーク', 0.65]]);
    expect(migrateV1(null, at)).toEqual([]);
  });
});
