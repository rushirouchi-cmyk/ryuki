import { describe, expect, it } from 'vitest';
import { agreement, codeCoverage, diffCodeTables, focusJobOf, parseCodeTable, unknownCodes } from '../src/metrics/jobcode';
import { reportRows } from '../src/metrics/report';
import { buildSnapshot, metaLines } from '../src/report/snapshot';
import { syncAll, EventLog } from '../src/sync/index';
import type { SheetSource } from '../src/sync/sources';

// 架空のコード表（実物と同じ列の並び）
const HEAD = ['コード（選択肢に出る名称）', '大区分', '小区分', '重点職種（集計用）', '備考'];
const T = [HEAD,
  ['建築＞施工管理（建築）', '建築', '施工管理（建築）', '施工管理'],
  ['電気＞施工管理（電気）', '電気', '施工管理（電気）', '施工管理'],
  ['電気＞生産技術', '電気', '生産技術', '生産技術'],
  ['営業', '営業', '営業', '営業', '技術営業は含めない'],
  [''],
];
const C = (id: string, prov: string, main: string, sub1 = '', ca = 'A') =>
  ({ _ca: ca, '候補者ID': id, '初回面談日': '2026-11-05', '仮コード（主）': prov, '確定コード（主）': main, '確定コード（副1）': sub1, '確定コード（副2）': '', '重点職種（確定）': '' });

describe('職種コード表（M7）', () => {
  it('解析：空行を飛ばし、重複・重点職種の不正を指摘する', () => {
    const { table, problems } = parseCodeTable([...T, ['営業', '営業', '営業', '営業'], ['新コード', 'x', 'y', '重点']]);
    expect(table.entries.map(e => e.code)).toEqual(['建築＞施工管理（建築）', '電気＞施工管理（電気）', '電気＞生産技術', '営業', '新コード']);
    expect(problems.map(p => p.row)).toEqual([7, 8]);
    expect(table.version).toMatch(/^CT-[0-9a-f]{8}$/);
  });

  it('版：同じ内容なら同じ、備考を変えても変わる。差分を出す', () => {
    const a = parseCodeTable(T).table;
    expect(parseCodeTable(T.map(r => [...r])).table.version).toBe(a.version);
    const T2 = T.map(r => [...r]);
    T2[4][4] = '変更';
    T2.push(['機械＞生産技術', '機械', '生産技術', '生産技術']);
    T2.splice(3, 1);
    const b = parseCodeTable(T2).table;
    expect(b.version).not.toBe(a.version);
    const d = diffCodeTables(a, b);
    expect(d.added.map(e => e.code)).toEqual(['機械＞生産技術']);
    expect(d.removed.map(e => e.code)).toEqual(['電気＞生産技術']);
    expect(d.changed.map(e => e.after.code)).toEqual(['営業']);
  });

  it('重点職種・表にないコード・一致率', () => {
    const t = parseCodeTable(T).table;
    const cs = [
      C('1', '建築＞施工管理（建築）', '建築＞施工管理（建築）'),
      C('2', '建築＞施工管理（建築）', '電気＞施工管理（電気）'), // 主は違うが重点職種は同じ
      C('3', '営業', '電気＞生産技術', '営業'), // 副で一致
      C('4', '営業', ''), // 確定なし → 数えない
      C('5', '', '謎のコード'),
    ];
    expect(cs.map(c => focusJobOf(c, t))).toEqual(['施工管理', '施工管理', '生産技術', '未確定', 'コード表にないコード']);
    expect(unknownCodes(cs, t)).toEqual([{ ca: 'A', id: '5', column: '確定コード（主）', code: '謎のコード' }]);
    expect(agreement(cs, t)).toEqual({ n: 3, main: 1, any: 2, focus: 2 });
    expect(agreement(cs, t, new Map([['1', '営業'], ['3', '電気＞生産技術']]))).toEqual({ n: 2, main: 1, any: 1, focus: 1 });
    expect(codeCoverage(cs)).toEqual({ candidates: 5, provisional: 4, confirmed: 4 });
  });

  it('外部提出の職種別はコード表で引き、版を埋め込む（表がなければシートの列）', () => {
    const t = parseCodeTable(T).table;
    const cs = [C('1', '', '建築＞施工管理（建築）'), C('2', '', '電気＞施工管理（電気）'), C('3', '', '')];
    const p = { kind: 'month' as const, key: '2026-11' };
    const opt = { stdRate: 0.35, offerDenom: 'interview' as const };
    expect(reportRows(cs, [], p, 'job', opt, { codeTable: t }).map(r => [r.key, r.counts.meet])).toEqual([['施工管理', 2], ['未確定', 1]]);
    expect(reportRows(cs, [], p, 'job', opt).map(r => r.key)).toEqual(['未確定']);
    const s = buildSnapshot({ cands: cs, sel: [], period: p, dimension: 'job', showCompany: false, opt, by: 'x', at: '2026-12-08T10:00:00+09:00', seq: 1, codeTable: t });
    expect(s.codeTableVersion).toBe(t.version);
    expect(metaLines(s).find(l => l[0] === '職種コード表の版')?.[1]).toBe(t.version);
  });

  it('同期：コード表を読み、ファイルごとの違いと表にないコードを注意にする。コード表が読めなくても同期は続く', async () => {
    const CH = ['候補者ID', '担当者', '流入元', '初回面談日'];
    const sheets: Record<string, Record<string, string[][]>> = {
      A: { '候補者!A1:A': [['候補者ID'], ['101']], '候補者!C1:E': [CH.slice(1), ['A', 'Indeed', '2026/11/05']], '候補者!G1:L': [[]],
        '候補者!W1:AE': [['面談日程確定日', '面談予定日', '面談結果', '応募求人コード', '仮コード（主）', '確定コード（主）'], ['', '', '', '', '', '謎のコード']],
        '選考!A1:A': [['候補者ID']], '選考!C1:R': [[]], '選考!T1:T': [[]], '職種コード!A1:E': T },
      B: { '候補者!A1:A': [['候補者ID']], '候補者!C1:E': [[]], '候補者!G1:L': [[]], '候補者!W1:AE': [[]], '選考!A1:A': [['候補者ID']], '選考!C1:R': [[]], '選考!T1:T': [[]], '職種コード!A1:E': T.slice(0, 3) },
      C: { '候補者!A1:A': [['候補者ID']], '候補者!C1:E': [[]], '候補者!G1:L': [[]], '候補者!W1:AE': [[]], '選考!A1:A': [['候補者ID']], '選考!C1:R': [[]], '選考!T1:T': [[]], '職種コード!A1:E': T },
    };
    const src: SheetSource[] = ['A', 'B', 'C', 'D'].map((ca, i) => ({ ca, spreadsheetId: ca, idFrom: 101 + i * 1000 }));
    sheets.D = { ...sheets.C };
    delete sheets.D['職種コード!A1:E'];
    const read = async (id: string, range: string) => { const v = sheets[id][range]; if (!v) throw new Error('x'); return v; };
    const r = await syncAll(read, { candidates: [], selections: [] }, new EventLog(), '2026-12-08T07:00:00+09:00', src);
    expect(r.status.every(s => s.ok)).toBe(true);
    expect(r.codeTable?.version).toBe(parseCodeTable(T).table.version);
    expect(r.codeTables.map(t => t.codes)).toEqual([4, 2, 4, 0]);
    expect(r.issues.filter(i => i.column === '職種コード').map(i => i.ca)).toEqual(['B']);
    expect(r.issues.filter(i => i.message === 'コード表にないコードです').map(i => [i.id, i.column])).toEqual([['101', '確定コード（主）']]);
  });
});
