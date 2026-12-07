import { describe, expect, it } from 'vitest';
import { syncAll, EventLog, type Snapshot } from '../src/sync/index';
import { joinColumns, readSource } from '../src/sync/read';
import type { SheetReader, SheetSource } from '../src/sync/sources';
import { alerts } from '../src/sync/alerts';
import { caView, coverView } from '../src/views/hr';

// 架空のデータ。列の並びは実シート（docs/SHEET_SCHEMA.md）と同じ
const CAND_HEAD = ['候補者ID', '氏名', '担当者', '流入元', '初回面談日', '現職会社名', '現年収(万円)', '希望年収(万円)', '返信企業', '返信求人', '活動状況', '次回接点日', '次回アクション', 'メモ', '進行中の選考数', '要対応', '提案あり', '推薦あり', '面接あり', '内定あり', '承諾あり', '入社あり', '面談日程確定日', '面談予定日', '面談結果', '応募求人コード', '仮コード（主）', '確定コード（主）', '確定コード（副1）', '確定コード（副2）', '重点職種（確定）'];
const SEL_HEAD = ['候補者ID', '氏名', '担当者', '企業名', '求人名', 'ステージ', '提案日', '推薦日', '初回面接日', '面接回数', '次回面接日', '内定日', '承諾日', '入社予定日', '入社日', '提示年収(万円)', '手数料率(空欄は標準)', '辞退・不採用の理由', '次の一手', '次の一手の期限', '状態'];

const cand = (o: Record<string, string>) => CAND_HEAD.map(h => o[h] ?? '');
const sel = (o: Record<string, string>) => SEL_HEAD.map(h => o[h] ?? '');

const colIndex = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
function fakeReader(files: Record<string, { cand: string[][]; sel: string[][] }>, seen: string[] = []): SheetReader {
  return async (id, range) => {
    seen.push(range);
    const f = files[id];
    if (!f) throw new Error('読めません');
    const [tab, a1] = range.split('!');
    const [, c1, c2] = a1.match(/^([A-Z]+)1:([A-Z]+)$/)!;
    const t = tab === '候補者' ? [CAND_HEAD, ...f.cand] : [SEL_HEAD, ...f.sel];
    return t.map(r => r.slice(colIndex(c1), colIndex(c2) + 1));
  };
}

const SRC: SheetSource[] = [{ ca: 'CA-A', spreadsheetId: 'a', idFrom: 1001 }, { ca: 'CA-B', spreadsheetId: 'b', idFrom: 2001 }];
const FILES = {
  a: {
    cand: [
      cand({ 候補者ID: '1', 氏名: '架空 一郎', 担当者: 'CA-A', 流入元: 'ビズリーチ', 初回面談日: '2026/11/20', メモ: '取り込まない', 活動状況: '活動中', 次回接点日: '2026/12/01', 面談日程確定日: '2026/11/15', 面談予定日: '2026/11/20', 面談結果: '着座' }),
      cand({ 候補者ID: '2', 担当者: 'CA-A', 流入元: 'Indeed', 初回面談日: '2026/11/22', 活動状況: '活動中', 面談日程確定日: '2026/11/18', 面談予定日: '2026/11/22' }),
      cand({ 候補者ID: '3', 担当者: 'CA-B', 流入元: 'Indeed' }), // 担当者違い → 取り込まない
      cand({ 候補者ID: '1001' }), // IDだけの空き行
    ],
    sel: [
      sel({ 候補者ID: '1', 氏名: '架空 一郎', 企業名: 'テスト社', 求人名: '施工管理', ステージ: '入社', 提案日: '2026/10/01', 推薦日: '2026/10/02', 初回面接日: '2026/10/10', 内定日: '2026/10/20', 承諾日: '2026/10/21', 入社日: '2026/11/01', '提示年収(万円)': '600', 次の一手: '自由記入' }),
      sel({ 候補者ID: '9', 企業名: 'X社', ステージ: '提案', 提案日: '2026/11/01' }), // 候補者なし
    ],
  },
  b: {
    cand: [cand({ 候補者ID: '2001', 担当者: 'CA-B', 流入元: 'えあわーく', 初回面談日: '2026/11/05' })],
    sel: [],
  },
};

describe('読み込み', () => {
  it('許可リストの列だけを読む（氏名・メモ・自由記入の列は取りにいかない）', async () => {
    const seen: string[] = [];
    const raw = await readSource(SRC[0], fakeReader(FILES, seen));
    expect(seen.some(r => /!B1|!N1|!M1|!S1/.test(r))).toBe(false);
    const all = JSON.stringify(raw);
    expect(all).not.toContain('架空');
    expect(all).not.toContain('取り込まない');
    expect(all).not.toContain('自由記入');
    expect(raw.candidates[0]).toMatchObject({ 候補者ID: '1', 担当者: 'CA-A', _row: '2' });
  });
  it('列をつなぐとき長さの違う範囲をそろえる', () => {
    expect(joinColumns([[['a'], ['1']], [['b', 'c'], ['2']]])).toEqual([['a', 'b', 'c'], ['1', '2', '']]);
  });
});

describe('同期', () => {
  it('検証して不正な行は取り込まず、理由を返す', async () => {
    const r = await syncAll(fakeReader(FILES), { candidates: [], selections: [] }, new EventLog(), '2026-12-08T09:00:00+09:00', SRC);
    expect(r.status).toEqual([
      { ca: 'CA-A', ok: true, candidates: 2, selections: 1 },
      { ca: 'CA-B', ok: true, candidates: 0, selections: 0 },
    ]);
    const msg = r.issues.filter(i => i.level === 'error').map(i => `${i.ca}:${i.sheet}:${i.row}:${i.column}`);
    expect(msg).toEqual(['CA-A:候補者:4:担当者', 'CA-A:選考:3:候補者ID', 'CA-B:候補者:2:流入元']);
    expect(r.snapshot.candidates[0]['初回面談日']).toBe('2026-11-20');
  });

  it('列の変化をイベントにし、同じデータで同期し直しても増えない', async () => {
    const log = new EventLog();
    const empty: Snapshot = { candidates: [], selections: [] };
    const r1 = await syncAll(fakeReader(FILES), empty, log, '2026-12-08T09:00:00+09:00', SRC);
    const types = r1.added.map(e => e.type);
    expect(types).toContain('meeting_result');
    expect(types).toContain('joined');
    const res = r1.added.find(e => e.type === 'meeting_result')!;
    expect(res).toMatchObject({ value: '着座', occurredAt: '2026-12-08', enteredBy: 'CA-A' });
    expect(r1.added.find(e => e.type === 'joined')!.occurredAt).toBe('2026-11-01');

    const r2 = await syncAll(fakeReader(FILES), r1.snapshot, log, '2026-12-08T10:00:00+09:00', SRC);
    expect(r2.added).toEqual([]);

    // 面談結果を変えると1件だけ増える
    const changed = structuredClone(FILES);
    changed.a.cand[1] = cand({ 候補者ID: '2', 担当者: 'CA-A', 流入元: 'Indeed', 初回面談日: '2026/11/22', 活動状況: '活動中', 面談日程確定日: '2026/11/18', 面談予定日: '2026/11/22', 面談結果: '不着座' });
    const r3 = await syncAll(fakeReader(changed), r2.snapshot, log, '2026-12-09T09:00:00+09:00', SRC);
    expect(r3.added.map(e => [e.candidateId, e.type, e.value])).toEqual([['2', 'meeting_result', '不着座']]);
    expect(log.events.length).toBe(r1.added.length + 1);
  });

  it('読めなかったファイルは前回の行を残す', async () => {
    const log = new EventLog();
    const r1 = await syncAll(fakeReader(FILES), { candidates: [], selections: [] }, log, '2026-12-08T09:00:00+09:00', SRC);
    const r2 = await syncAll(fakeReader({ b: FILES.b }), r1.snapshot, log, '2026-12-08T10:00:00+09:00', SRC);
    expect(r2.status[0]).toMatchObject({ ca: 'CA-A', ok: false });
    expect(r2.snapshot.candidates.filter(c => c._ca === 'CA-A').length).toBe(2);
    expect(r2.added).toEqual([]);
  });
});

describe('入力漏れ', () => {
  it('面談結果の空・次回接点日・次の一手の期限', async () => {
    const r = await syncAll(fakeReader(FILES), { candidates: [], selections: [] }, new EventLog(), '2026-12-08T09:00:00+09:00', SRC);
    const a = alerts(r.snapshot.candidates, r.snapshot.selections, '2026-12-08');
    expect(a.map(x => [x.id, x.kind])).toEqual([
      ['2', '次回接点日が未設定'],
      ['2', '面談予定日を過ぎたが面談結果が空'],
      ['1', '次回接点日を過ぎている'],
    ]);
  });
});

describe('人材紹介ビュー', () => {
  it('表紙とCA別', async () => {
    const r = await syncAll(fakeReader(FILES), { candidates: [], selections: [] }, new EventLog(), '2026-12-08T09:00:00+09:00', SRC);
    const cover = coverView(r.snapshot, '2026-11', {}, () => 0, ch => (ch === 'ビズリーチ' ? 0.6 : null));
    expect(cover.total).toMatchObject({ meet: 2, joins: 1, sales: 210, meetRate: 0.5 });
    expect(cover.byCa.map(x => x.owner)).toEqual(['後内', '木森', '金本', '担当未設定・他']);
    expect(cover.channels.find(c => c.ch === 'ビズリーチ')!.cur).toMatchObject({ joins: 1, salesYen: 2100000 });
    const v = caView(r.snapshot, 'CA-A', '2026-11', {}, '2026-12-08');
    expect(v.candidates.map(c => c.id)).toEqual(['1', '2']);
    expect(v.selections).toEqual([]);
    expect(v.metrics.meetRate).toBe(0.5);
  });
});
