import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { Row } from '../src/ingest/util';
import { maskRows, periodLabel, periodMonths, quarterOf, reportRows, type ReportRow } from '../src/metrics/report';
import { imagePdf } from '../src/report/pdf';
import { buildSnapshot, diffCells, tableOf } from '../src/report/snapshot';
import { snapshotXlsx } from '../src/report/xlsx';

// 架空のデータ。候補者10人（ビズリーチ6・Indeed4）、施工管理と営業
const cands: Row[] = Array.from({ length: 10 }, (_, i) => ({
  '候補者ID': `T${i + 1}`, '担当者': 'A', '流入元': i < 6 ? 'ビズリーチ' : 'Indeed',
  '初回面談日': '2026-11-0' + ((i % 9) + 1), '重点職種（確定）': i < 7 ? '施工管理' : i < 9 ? '営業' : '',
}));
const sel: Row[] = [
  ...Array.from({ length: 6 }, (_, i) => ({ '候補者ID': `T${i + 1}`, '企業名': 'K社', '求人名': '施工管理職', '推薦日': '2026-11-10', '初回面接日': '2026-11-15', '内定日': '2026-11-20', '入社日': '2026-12-01', '提示年収(万円)': '500', '手数料率(空欄は標準)': '30%' })),
  { '候補者ID': 'T7', '企業名': 'L社', '求人名': '営業職', '推薦日': '2026-11-11', '内定日': '2026-12-02' },
];
const opt = { stdRate: 0.35, offerDenom: 'interview' as const };
const at = '2026-12-08T10:00:00+09:00';

describe('期間', () => {
  it('月と四半期', () => {
    expect(periodMonths({ kind: 'quarter', key: '2026-Q4' })).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(periodLabel({ kind: 'quarter', key: '2026-Q4' })).toBe('2026年10〜12月');
    expect(periodLabel({ kind: 'month', key: '2026-11' })).toBe('2026年11月');
    expect(quarterOf('2027-01')).toBe('2027-Q1');
  });
});

describe('外部提出の集計', () => {
  it('流入元別（5択は0でも出す）', () => {
    const r = reportRows(cands, sel, { kind: 'month', key: '2026-11' }, 'channel', opt);
    expect(r.map(x => x.key)).toEqual(['Indeed', 'Airワーク', 'ビズリーチ', 'オープンワーク', 'リファラル']);
    expect(r.find(x => x.key === 'ビズリーチ')!.counts).toMatchObject({ meet: 6, recCount: 6, itv: 6, offers: 6, joins: 0 });
  });
  it('四半期は月の合計。職種の空欄は未確定で最後', () => {
    const r = reportRows(cands, sel, { kind: 'quarter', key: '2026-Q4' }, 'job', opt);
    expect(r.map(x => x.key)).toEqual(['営業', '施工管理', '未確定']);
    const s = r.find(x => x.key === '施工管理')!.counts;
    expect(s).toMatchObject({ meet: 7, offers: 7, joins: 6 });
    expect(s.sales).toBeCloseTo(900); // 500×30%×6
  });
  it('決定先求人：内定か入社が期間内の選考。既定は求人名だけ', () => {
    const r = reportRows(cands, sel, { kind: 'month', key: '2026-12' }, 'placement', opt);
    expect(r.map(x => [x.key, x.counts.offers, x.counts.joins])).toEqual([['施工管理職', 0, 6], ['営業職', 1, 0]]);
    expect(reportRows(cands, sel, { kind: 'month', key: '2026-12' }, 'placement', opt, { showCompany: true })[0].key).toBe('K社：施工管理職');
  });
});

describe('少数の扱い', () => {
  const row = (key: string, offers: number, joins: number, sales: number): ReportRow =>
    ({ key, counts: { meet: 0, recCount: 0, itv: 0, offers, joins, sales } });
  it('1〜4は伏せ、入社が少ない行の売上は非表示', () => {
    const m = maskRows([row('a', 10, 6, 900), row('b', 2, 0, 0), row('c', 7, 0, 0)], ['offers', 'joins', 'sales']);
    expect(m.rows[0].cells).toEqual({ offers: 10, joins: 6, sales: 900 });
    expect(m.rows[1].cells.offers).toBe('1〜4');
    // offers で伏せたのが1つだけ → 次に小さい c(7) も伏せる（補助秘匿）
    expect(m.rows[2].cells.offers).toBe('非表示');
    expect(m.total.cells).toEqual({ offers: 19, joins: 6, sales: 900 });
  });
  it('伏せる相手がいなければ合計を伏せる。0は伏せない', () => {
    const m = maskRows([row('a', 3, 0, 0), row('b', 0, 0, 0)], ['offers']);
    expect(m.rows.map(r => r.cells.offers)).toEqual(['1〜4', 0]);
    expect(m.total.cells.offers).toBe('1〜4');
    const m2 = maskRows([row('a', 1, 1, 150), row('b', 0, 0, 0)], ['joins', 'sales']);
    expect(m2.rows[0].cells).toEqual({ joins: '1〜4', sales: '非表示' });
    expect(m2.total.cells).toEqual({ joins: '1〜4', sales: '非表示' });
  });
});

describe('スナップショット', () => {
  const snap = () => buildSnapshot({ cands, sel, period: { kind: 'month', key: '2026-11' }, dimension: 'channel', showCompany: true, opt, by: 'テスト', at, seq: 2 });
  it('版・定義・設定を埋め込み、企業名の設定は決定先求人のときだけ', () => {
    const s = snap();
    expect(s.id).toBe('R-20261208-002');
    expect(s.definitionVersion).toMatch(/^v1/);
    expect(s.showCompany).toBe(false);
    expect(s.columns.map(c => c.label)).toEqual(['面談', '推薦', '初回面接', '内定', '入社', '売上（万円）']);
    expect(tableOf(s).rows.find(r => r[0] === 'Indeed')).toEqual(['Indeed', '1〜4', '1〜4', '0', '0', '0', '0']);
    expect(JSON.stringify(s)).not.toMatch(/K社/);
  });
  it('データが変わると差のセル数を出す（固定した値は変わらない）', () => {
    const s = snap();
    const before = JSON.stringify(s);
    const more = [...cands, { '候補者ID': 'T99', '流入元': 'Indeed', '初回面談日': '2026-11-20' }];
    const s2 = buildSnapshot({ cands: more, sel, period: s.period, dimension: 'channel', showCompany: false, opt, by: 'テスト', at, seq: 3 });
    expect(diffCells(s, s2)).toBeGreaterThan(0);
    expect(diffCells(s, snap())).toBe(0);
    expect(JSON.stringify(s)).toBe(before);
  });
  it('xlsx に集計と定義のシートが入る', async () => {
    const z = await JSZip.loadAsync(await snapshotXlsx(snap()));
    const wb = await z.file('xl/workbook.xml')!.async('string');
    expect(wb).toContain('name="集計"');
    expect(wb).toContain('name="定義"');
    const s1 = await z.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(s1).toContain('1〜4');
    expect(s1).toContain('<v>6</v>');
    const s2 = await z.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(s2).toContain('R-20261208-002');
    expect(s2).toContain('少数の扱い');
  });
});

describe('PDF', () => {
  it('ページ数と相互参照表の位置が正しい', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
    const pdf = imagePdf([{ jpeg, width: 10, height: 7 }, { jpeg, width: 10, height: 7 }]);
    const txt = new TextDecoder('latin1').decode(pdf);
    expect(txt.startsWith('%PDF-1.4')).toBe(true);
    expect(txt).toContain('/Count 2');
    const xref = Number(/startxref\n(\d+)/.exec(txt)![1]);
    expect(txt.slice(xref, xref + 4)).toBe('xref');
    const offs = [...txt.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]));
    offs.forEach((o, i) => expect(txt.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });
});
