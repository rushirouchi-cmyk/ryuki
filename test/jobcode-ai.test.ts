import { describe, expect, it } from 'vitest';
import { aiItems, aiPrompt, batches, parseAiReply } from '../src/jobcode/ai';
import { parseCodeTable } from '../src/metrics/jobcode';
import { aiComparison } from '../src/views/jobcode';

// 架空のデータだけ
const table = parseCodeTable([['コード', '大区分', '小区分', '重点職種', '備考'],
  ['建築＞施工管理（建築）', '建築', '施工管理（建築）', '施工管理'], ['電気＞生産技術', '電気', '生産技術', '生産技術'], ['営業', '営業', '営業', '営業']]).table;
const cands: Record<string, string>[] = [
  { _ca: 'A', '候補者ID': '9101', '応募求人コード': 'J-001', '返信求人': '現場監督', '返信企業': '架空工務店', '現年収(万円)': '512', '仮コード（主）': '営業', '確定コード（主）': '建築＞施工管理（建築）' },
  { _ca: 'A', '候補者ID': '9102', '応募求人コード': '', '返信求人': '', '返信企業': '架空商事', '仮コード（主）': '営業', '確定コード（主）': '営業' },
  { _ca: 'A', '候補者ID': '9103', '応募求人コード': '', '返信求人': '', '仮コード（主）': '', '確定コード（主）': '電気＞生産技術' },
];
const sel = [
  { '候補者ID': '9102', '企業名': '架空電機', '求人名': '法人営業' },
  { '候補者ID': '9102', '企業名': '架空電機2', '求人名': '法人営業' },
  { '候補者ID': '9999', '企業名': '別社', '求人名': '設備保全' },
];

describe('AI推定（求人側の情報だけ）', () => {
  it('3項目のどれかがある候補者だけを通し番号で並べる', () => {
    const it = aiItems(cands, sel);
    expect(it).toEqual([
      { k: 'k1', id: '9101', applied: 'J-001', replied: '現場監督', jobs: [] },
      { k: 'k2', id: '9102', applied: '', replied: '', jobs: ['法人営業'] },
    ]);
  });

  it('送る文に候補者ID・企業名・年収・コードの答えを入れない', () => {
    const p = aiPrompt(table, aiItems(cands, sel));
    for (const s of ['9101', '9102', '架空工務店', '架空商事', '架空電機', '512', '確定コード', '仮コード']) expect(p).not.toContain(s);
    expect(p).toContain('現場監督');
    expect(p).toContain('"k":"k2"');
    expect(p).toContain('建築＞施工管理（建築）（重点職種：施工管理）');
  });

  it('返答を検証して候補者IDに戻す（一覧にないコード・知らない k・重複は捨てる）', () => {
    const items = aiItems(cands, sel);
    const r = parseAiReply([
      { k: 'k1', code: '建築＞施工管理（建築）', confidence: 1.4 },
      { k: 'k1', code: '営業', confidence: 0.5 },
      { k: 'k2', code: '架空のコード', confidence: 0.9 },
      { k: 'k9', code: '営業', confidence: 0.9 },
    ], items, table);
    expect(r.estimates).toEqual([{ id: '9101', code: '建築＞施工管理（建築）', confidence: 1 }]);
    expect(r.invalid).toBe(3);
    expect(parseAiReply([{ k: 'k2', code: '', confidence: 0 }], items, table)).toEqual({ estimates: [], invalid: 0, blank: 1 });
    expect(parseAiReply({ not: 'array' }, items, table).estimates).toEqual([]);
  });

  it('同じ人で仮コードと並べて一致率を出す', () => {
    const c = aiComparison(cands, table, [{ id: '9101', code: '建築＞施工管理（建築）', confidence: 0.9 }, { id: '9102', code: '営業', confidence: 0.5 }]);
    expect(c.ai).toEqual({ n: 2, main: 2, any: 2, focus: 2 });
    expect(c.aiHigh).toEqual({ n: 1, main: 1, any: 1, focus: 1 });
    expect(c.provisional).toEqual({ n: 2, main: 1, any: 1, focus: 1 });
  });

  it('分割', () => {
    expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});
