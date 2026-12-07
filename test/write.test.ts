import { describe, expect, it } from 'vitest';
import { readSource } from '../src/sync/read';
import type { SheetSource } from '../src/sync/sources';
import { validate } from '../src/sync/validate';
import { addCandidate, addSelection, applyEdit, checkFields, readPrivate, toSheetValue, WriteError } from '../src/sync/write';
import { crmCards, inTab, tabOf } from '../src/views/crm';

// 架空のシート（列は CA別ファイルと同じ並び）。氏名・現職・メモには架空の文字だけを入れる
const CH = ['候補者ID', '氏名', '担当者', '流入元', '初回面談日', '現職会社名', '現年収(万円)', '希望年収(万円)', '返信企業', '返信求人', '活動状況', '次回接点日', '次回アクション', 'メモ',
  ...'OPQRSTUV'.split('').map(x => '式' + x), '面談日程確定日', '面談予定日', '面談結果', '応募求人コード', '仮コード（主）', '確定コード（主）', '確定コード（副1）', '確定コード（副2）', '重点職種（確定）'];
const SH = ['候補者ID', '氏名', '担当者', '企業名', '求人名', 'ステージ', '提案日', '推薦日', '初回面接日', '面接回数', '次回面接日', '内定日', '承諾日', '入社予定日', '入社日', '提示年収(万円)', '手数料率(空欄は標準)', '辞退・不採用の理由', '次の一手', '次の一手の期限'];
const src: SheetSource = { ca: 'A', spreadsheetId: 'fake', idFrom: 101 };

function sheet() {
  const cand = (id: string, o: Record<string, string>) => CH.map(h => (h === '候補者ID' ? id : h === '担当者' ? 'A' : h === '氏名' ? '架空氏名' + id : h === 'メモ' ? '架空メモ' : o[h] ?? ''));
  const sel = (id: string, o: Record<string, string>) => SH.map(h => (h === '候補者ID' ? id : h === '担当者' ? 'A' : h === '氏名' ? '架空氏名' : o[h] ?? ''));
  const g: Record<string, string[][]> = {
    '候補者': [CH, cand('101', { '流入元': 'Indeed', '活動状況': '活動中', '次回接点日': '2026/12/10' }), cand('102', { '流入元': 'ビズリーチ', '活動状況': '決定' }), ['103'], ['104']],
    '選考': [SH, sel('101', { '企業名': 'X社', '求人名': '施工管理', 'ステージ': '推薦・書類選考中', '提案日': '2026/12/01', '推薦日': '2026/12/02', '次の一手': '架空の一手' }), ['', '', ''], sel('102', { '企業名': 'Y社', '求人名': '営業', 'ステージ': '入社' })],
  };
  const col = (A: string) => [...A].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const reads: string[] = [];
  const writes: [string, string[][]][] = [];
  const read = async (_id: string, range: string) => {
    reads.push(range);
    const m = /^(.+)!([A-Z]+)(\d+)(?::([A-Z]+)(\d*))?$/.exec(range)!;
    const t = g[m[1]], a = col(m[2]), z = col(m[4] ?? m[2]);
    const r0 = Number(m[3]) - 1, r1 = m[5] ? Number(m[5]) - 1 : m[4] ? t.length - 1 : r0;
    return t.slice(r0, r1 + 1).map(r => Array.from({ length: z - a + 1 }, (_, i) => r[a + i] ?? ''));
  };
  const write = async (_id: string, range: string, values: string[][]) => {
    writes.push([range, values]);
    const m = /^(.+)!([A-Z]+)(\d+)(?::([A-Z]+)\d+)?$/.exec(range)!;
    const t = g[m[1]], r = Number(m[3]) - 1, a = col(m[2]);
    while (t.length <= r) t.push([]);
    values[0].forEach((v, i) => { t[r][a + i] = v; });
  };
  return { g, read, write, reads, writes };
}

describe('シートへの書き戻し', () => {
  it('候補者IDで行を探し、変えた欄だけを書く。日付は YYYY/MM/DD', async () => {
    const s = sheet();
    const base = { '活動状況': '活動中', '次回接点日': '2026-12-10', 'メモ': '架空メモ' };
    const r = await applyEdit(s.read, s.write, src, { kind: 'candidate', id: '101' }, base, { ...base, '次回接点日': '2026-12-20', 'メモ': '=1+1' });
    expect(r).toEqual({ row: 2, written: ['次回接点日', 'メモ'] });
    expect(s.writes).toEqual([['候補者!L2', [['2026/12/20']]], ['候補者!N2', [["'=1+1"]]]]);
  });
  it('開いた後に他で変わった欄があれば書かない', async () => {
    const s = sheet();
    s.g['候補者'][1][11] = '2026/12/15';
    await expect(applyEdit(s.read, s.write, src, { kind: 'candidate', id: '101' }, { '次回接点日': '2026-12-10' }, { '次回接点日': '2026-12-20' }))
      .rejects.toThrow(/他の場所で変更されています（次回接点日）/);
    expect(s.writes).toEqual([]);
  });
  it('選考は候補者ID＋企業名＋求人名で探す。氏名の列は読まない', async () => {
    const s = sheet();
    await applyEdit(s.read, s.write, src, { kind: 'selection', key: '101|X社|施工管理' }, { 'ステージ': '推薦・書類選考中', '初回面接日': '' }, { 'ステージ': '面接', '初回面接日': '2026-12-08' });
    expect(s.writes.map(w => w[0])).toEqual(['選考!F2', '選考!I2']);
    expect(s.reads.some(r => /!B|!F1:|候補者!A1:Z|候補者!A1:B/.test(r))).toBe(false);
    await expect(applyEdit(s.read, s.write, src, { kind: 'selection', key: '101|Z社|' }, { 'ステージ': '提案' }, { 'ステージ': '面接' })).rejects.toBeInstanceOf(WriteError);
  });
  it('書けない列・選択肢にない値は書かない', async () => {
    const s = sheet();
    await expect(applyEdit(s.read, s.write, src, { kind: 'candidate', id: '101' }, { '現職会社名': '' }, { '現職会社名': '架空' })).rejects.toThrow(/現職会社名/);
    await expect(applyEdit(s.read, s.write, src, { kind: 'selection', key: '101|X社|施工管理' }, { 'ステージ': '' }, { 'ステージ': '面談' })).rejects.toThrow(/ステージ/);
    expect(s.writes).toEqual([]);
    expect(checkFields('selection', { 'ステージ': '内定', '内定日': '' }).warnings[0]).toMatch(/提案日/);
  });
  it('選考の追加は候補者IDが空いた最初の行。重複は断る', async () => {
    const s = sheet();
    const r = await addSelection(s.read, s.write, src, '101', { '企業名': 'Z社', '求人名': '設計', 'ステージ': '提案', '提案日': '2026-12-08' });
    expect(r.row).toBe(3);
    expect(s.writes).toEqual([['選考!D3:G3', [['Z社', '設計', '提案', '2026/12/08']]], ['選考!A3', [['101']]]]);
    await expect(addSelection(s.read, s.write, src, '101', { '企業名': 'Z社', '求人名': '設計', 'ステージ': '提案', '提案日': '' })).rejects.toThrow(/すでにあります/);
    await expect(addSelection(s.read, s.write, src, '999', { '企業名': 'Z社', '求人名': '', 'ステージ': '提案', '提案日': '' })).rejects.toThrow(/見つかりません/);
  });
  it('数字・率の書き方', () => {
    expect(toSheetValue('提示年収(万円)', '５００')).toBe('500');
    expect(toSheetValue('次の一手', '-電話')).toBe("'-電話");
    expect(toSheetValue('推薦日', '2026-1-5')).toBe('2026/01/05');
    expect(toSheetValue('推薦日', '2026-01-05')).toBe('2026/01/05');
  });
});

describe('候補者の追加と氏名', () => {
  it('IDだけの空き行を使い、氏名・担当者・流入元などを書く', async () => {
    const s = sheet();
    const r = await addCandidate(s.read, s.write, src, { '氏名': '架空太郎', '流入元': 'リファラル', '初回面談日': '2026-12-08', '活動状況': '活動中', '次回接点日': '2026-12-15' });
    expect(r).toMatchObject({ row: 4, id: '103' });
    expect(s.writes).toEqual([['候補者!B4:E4', [['架空太郎', 'A', 'リファラル', '2026/12/08']]], ['候補者!K4:L4', [['活動中', '2026/12/15']]]]);
  });
  it('空き行がなければ次のIDを振る（IDは最後に書く）', async () => {
    const s = sheet();
    s.g['候補者'].splice(3, 2);
    const r = await addCandidate(s.read, s.write, src, { '氏名': '架空花子', '流入元': '', '初回面談日': '', '活動状況': '活動中', '次回接点日': '' });
    expect(r).toMatchObject({ row: 4, id: '103' });
    expect(s.writes.at(-1)).toEqual(['候補者!A4', [['103']]]);
  });
  it('同じ氏名がいれば確認を求め、許可されたときだけ書く', async () => {
    const s = sheet();
    const f = { '氏名': '架空氏名 101', '流入元': 'Indeed', '初回面談日': '', '活動状況': '', '次回接点日': '' };
    expect(await addCandidate(s.read, s.write, src, f)).toMatchObject({ sameName: ['101'], row: 0 });
    expect(s.writes).toEqual([]);
    expect((await addCandidate(s.read, s.write, src, f, { sameNameOk: true })).id).toBe('103');
  });
  it('氏名の書き換え。空・選択肢にない流入元は書かない。エラーに氏名を入れない', async () => {
    const s = sheet();
    await applyEdit(s.read, s.write, src, { kind: 'candidate', id: '102' }, { '氏名': '架空氏名102' }, { '氏名': '架空改名' });
    expect(s.writes).toEqual([['候補者!B3', [['架空改名']]]]);
    const e = await applyEdit(s.read, s.write, src, { kind: 'candidate', id: '102' }, { '氏名': '架空改名' }, { '氏名': '' }).catch(x => x);
    expect(String(e.message)).toMatch(/氏名/);
    expect(String(e.message)).not.toMatch(/架空/);
    await expect(applyEdit(s.read, s.write, src, { kind: 'candidate', id: '102' }, { '流入元': 'ビズリーチ' }, { '流入元': 'ハローワーク' })).rejects.toThrow(/流入元/);
  });
});

describe('氏名・自由記入は同期に入らない', () => {
  it('顧客管理だけが読み、同期の行には氏名・次回アクション・メモ・次の一手がない', async () => {
    const s = sheet();
    const f = await readPrivate(s.read, src);
    expect(f.cand.get('101')).toEqual({ '氏名': '架空氏名101', '次回アクション': '', 'メモ': '架空メモ' });
    expect(f.sel.get('101|X社|施工管理')).toEqual({ '次の一手': '架空の一手' });
    const v = validate(await readSource(src, s.read));
    const keys = new Set([...v.candidates, ...v.selections].flatMap(r => Object.keys(r)));
    for (const k of ['メモ', '次回アクション', '次の一手', '氏名', '現職会社名']) expect(keys.has(k)).toBe(false);
  });
});

describe('ステージ別タブ', () => {
  it('進行中で一番進んだステージ、なければ活動状況', async () => {
    const s = sheet();
    const v = validate(await readSource(src, s.read));
    const cards = crmCards(v, 'A', '2026-12-08');
    expect(cards.map(c => [c.id, c.tab])).toEqual([['101', '提案・推薦'], ['102', '入社・終了']]);
    expect(inTab(cards, '要対応').map(c => c.id)).toEqual(['101']); // 次の一手の期限が未設定
    expect(tabOf({ '候補者ID': '1', _ca: 'A', '活動状況': '活動中' }, [])).toBe('面談前後');
  });
});
