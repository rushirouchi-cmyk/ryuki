import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { plan, run } from '../src/jobs/cli';
import { isMonday } from '../src/jobs/mail';
import { hrRangeCounts } from '../src/metrics/hr';

// 架空のデータだけを使う
const CAND: Record<string, string[][]> = {
  '候補者!A1:A': [['候補者ID'], ['2001'], ['2002']],
  '候補者!C1:E': [['担当者', '流入元', '初回面談日'], ['木森', 'Indeed', '2026/12/02'], ['木森', 'ビズリーチ', '2026/11/20']],
  '候補者!G1:L': [['現年収(万円)', '希望年収(万円)', '返信企業', '返信求人', '活動状況', '次回接点日'], ['', '', '', '', '活動中', '2026/12/01'], ['', '', '', '', '活動中', '']],
  '候補者!W1:AE': [['面談日程確定日', '面談予定日', '面談結果', '応募求人コード', '仮コード（主）', '確定コード（主）', '確定コード（副1）', '確定コード（副2）', '重点職種（確定）']],
  '選考!A1:A': [['候補者ID'], ['2002']],
  '選考!C1:R': [['担当者', '企業名', '求人名', 'ステージ', '提案日', '推薦日', '初回面接日', '面接回数', '次回面接日', '内定日', '承諾日', '入社予定日', '入社日', '提示年収(万円)', '手数料率(空欄は標準)', '辞退・不採用の理由'],
    ['木森', '架空社', '施工管理', '面接', '2026/11/25', '2026/12/01', '2026/12/03', '1', '', '', '', '', '', '', '', '']],
  '選考!T1:T': [['次の一手の期限'], ['2026/12/04']],
  '職種コード!A1:E': [['コード', '大区分', '小区分', '重点職種', '備考'], ['建築＞施工管理（建築）', '建築', '施工管理（建築）', '施工管理']],
};

function fixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kpi-job-'));
  fs.mkdirSync(path.join(dir, 'sheets'));
  fs.mkdirSync(path.join(dir, 'csv'));
  for (const it of plan().sheets) {
    if (it.ca === '木森') fs.writeFileSync(path.join(dir, it.file), JSON.stringify({ range: it.range, values: CAND[it.range] }));
    else if (it.ca === '後内') fs.writeFileSync(path.join(dir, it.file), JSON.stringify({ values: CAND[it.range].slice(0, 1) }));
    // 金本さんの分は置かない（読めなかった扱い）
  }
  fs.writeFileSync(path.join(dir, 'csv', 'daily.csv'), '日付,表示回数,クリック数,応募開始数,応募数,費用\n2026/12/01,100,10,2,1,1000\n2026/12/06,50,5,1,1,500\n2026/12/07,999,9,9,9,9999\n');
  fs.writeFileSync(path.join(dir, 'csv', 'bad.csv'), 'a,b\n1,2\n');
  return dir;
}

describe('定期処理（M6）', () => {
  it('plan は氏名・自由記入の列（候補者 B・M・N、選考 B・S）を読まない', () => {
    const p = plan();
    expect(p.sheets.length).toBeGreaterThan(0);
    for (const it of p.sheets) {
      expect(it.range).not.toMatch(/^候補者!(A1:B|M1|N1|B1)/);
      expect(it.range).not.toMatch(/^選考!(B1|S1|A1:[B-Z])/);
    }
    expect(new Set(p.sheets.map(s => s.file)).size).toBe(p.sheets.length);
  });

  it('hrRangeCounts は期間の両端を含めて数える', () => {
    const c = [{ '初回面談日': '2026/11/30' }, { '初回面談日': '2026/12/06' }, { '初回面談日': '2026/12/07' }];
    const s: Record<string, string>[] = [{ '推薦日': '2026/12/01', '入社日': '2026/12/02', '提示年収(万円)': '500', '手数料率(空欄は標準)': '' },
      { '入社日': '2026/12/03', '提示年収(万円)': '400', '手数料率(空欄は標準)': '30%' }];
    const r = hrRangeCounts(c, s, '2026-11-30', '2026-12-06');
    expect(r.meet).toBe(2);
    expect(r.recCount).toBe(1);
    expect(r.joins).toBe(2);
    expect(r.sales).toBeCloseTo(500 * 0.35 + 400 * 0.3);
  });

  it('isMonday', () => {
    expect(isMonday('2026-12-07')).toBe(true);
    expect(isMonday('2026-12-08')).toBe(false);
  });

  it('月曜：週次サマリー（先週月〜日）と、該当のあるCAだけの通知・管理者の全員分を作る', async () => {
    const dir = fixture();
    const r = await run(dir, '2026-12-07');
    const drafts = JSON.parse(fs.readFileSync(path.join(dir, 'drafts.json'), 'utf8')) as { to: string[]; subject: string; body: string }[];
    expect(r.csv).toEqual({ files: 2, ingested: 1, rejected: 1 });
    expect(drafts.map(d => d.subject)).toEqual([
      '【採用KPI】週次サマリー 11/30〜12/6',
      '【採用KPI】入力漏れ・期限切れ 3件（木森さん・12/7）',
      '【採用KPI】入力漏れ・期限切れ 全員分 3件（12/7）',
    ]);
    const [weekly, kimori, admin] = drafts;
    expect(weekly.body).toContain('面談 1／推薦 1／初回面接 1');
    expect(weekly.body).toContain('表示 150／クリック 15'); // 12/7 の行は入らない
    expect(weekly.body).toContain('金本さんのシートを読めませんでした');
    expect(kimori.to).toEqual(['ykimori@infralink.co.jp']);
    expect(kimori.body).not.toContain('金本');
    expect(admin.body).toContain('■ 後内さん（0件）');
    expect(admin.body).toContain('bad.csv');
    // 本人に該当がない後内さん・金本さんには個別の下書きを作らない（後内さんは管理者分に含める）
    expect(drafts.filter(d => d.to.includes('nkanemoto@infralink.co.jp'))).toHaveLength(0);
  });

  it('火曜：週次サマリーは作らない', async () => {
    const dir = fixture();
    await run(dir, '2026-12-08');
    const drafts = JSON.parse(fs.readFileSync(path.join(dir, 'drafts.json'), 'utf8')) as { subject: string }[];
    expect(drafts.some(d => d.subject.includes('週次'))).toBe(false);
  });
});

describe('Driveフォルダ（ページ側）の応答の取り出し', () => {
  it('search_files：CSV・ZIPだけを拾い、次ページのトークンを返す', async () => {
    const { driveFilesOf } = await import('../src/ui/mcpDrive');
    const r = driveFilesOf(JSON.stringify({ files: [{ id: 'a', title: 'x.csv' }, { id: 'b', title: 'y.zip' }, { id: 'c', title: 'メモ.txt' }], nextPageToken: 't' }));
    expect(r).toEqual({ files: [{ id: 'a', name: 'x.csv' }, { id: 'b', name: 'y.zip' }], next: 't' });
    expect(driveFilesOf({ content: { files: [{ id: 'a', name: 'x.CSV' }] } }).files).toHaveLength(1);
  });
  it('download_file_content：いくつかの形の base64 を取り出す', async () => {
    const { bytesOf } = await import('../src/ui/mcpDrive');
    const b = Buffer.from('日付,表示回数\n').toString('base64');
    const dec = (u: Uint8Array | null) => (u ? new TextDecoder().decode(u) : null);
    expect(dec(bytesOf({ content: b }))).toBe('日付,表示回数\n');
    expect(dec(bytesOf(JSON.stringify({ mimeType: 'text/csv', content: b })))).toBe('日付,表示回数\n');
    expect(dec(bytesOf({ content: [{ type: 'resource', resource: { uri: 'x', blob: b } }] }))).toBe('日付,表示回数\n');
    expect(bytesOf({ content: '(file sent separately)' })).toBeNull();
  });
});
