'use client';
/**
 * 求人広告運用ビュー（M2）。取り込み → 整合チェック → 週次・求人別・クライアント別・Airワーク期間集計。
 * 現段階ではデータはこのブラウザのメモリ上だけに置く（保存・ログイン・権限は M0 以降）。
 */
import JSZip from 'jszip';
import { useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { runChecks, type CheckLevel } from '../ingest/checks';
import type { FileKind } from '../ingest/detect';
import { IngestStore, type IngestResult } from '../ingest/store';
import { rangeFromName, type Period } from '../ingest/util';
import {
  airApplicantCount, airPeriodReport, clientRows, indeedJobRows, MEDIA_LABEL, monthOptions, weekly,
  type MediaKey, type TotalsRow,
} from '../views/ads';

const KIND_LABEL: Record<FileKind, string> = {
  indeed_daily: 'Indeed 日次', indeed_jobs: 'Indeed 求人別', indeed_applicants: 'Indeed 応募者',
  air_ads: 'Airワーク 広告別', air_jobs: 'Airワーク 求人別', air_applicants: 'Airワーク 応募者', unknown: '不明',
};
const LEVEL: Record<CheckLevel, [string, string]> = { ok: ['ok', 'OK'], warn: ['wn', '確認'], error: ['er', '不一致'] };

const NA = <span className="na">—</span>;
const f0 = (n: number | null) => (n == null ? NA : Math.round(n).toLocaleString('ja-JP'));
const yen = (n: number | null) => (n == null ? NA : '¥' + Math.round(n).toLocaleString('ja-JP'));
const pc = (n: number | null) => (n == null ? NA : (n * 100).toFixed(1) + '%');
const nowMonth = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7); // 日本時間
const monthLabel = (m: string) => m.replace('-', '年') + '月';

interface LogLine { name: string; result: IngestResult }

function Table({ head, rows, foot }: { head: string[]; rows: ReactNode[][]; foot?: ReactNode[] }) {
  return (
    <div className="wrap">
      <table>
        <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}
          {foot && <tr className="tot">{foot.map((c, j) => <td key={j}>{c}</td>)}</tr>}
        </tbody>
      </table>
    </div>
  );
}

const totalsCells = (t: TotalsRow, label: ReactNode = t.key) =>
  [label, f0(t.imp), f0(t.clk), f0(t.app), yen(t.cost), yen(t.cpa)];

export default function AdsApp() {
  const store = useRef(new IngestStore()).current;
  const [rev, setRev] = useState(0);
  const [log, setLog] = useState<LogLine[]>([]);
  const [media, setMedia] = useState<MediaKey>('indeed');
  const [picked, setPicked] = useState('');
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const months = useMemo(() => monthOptions(store, nowMonth()), [store, rev]);
  const latestData = useMemo(() => [...store.indeedDaily.keys()].sort().pop()?.slice(0, 7), [store, rev]);
  const m = picked && months.includes(picked) ? picked : latestData ?? months[0];

  async function addFiles(files: File[]) {
    setBusy(true);
    const manual: Period | undefined = from && to ? { from, to } : undefined;
    const lines: LogLine[] = [];
    const one = (name: string, text: string, outer?: string) => {
      const p = rangeFromName(name) ?? (outer ? rangeFromName(outer) : null) ?? manual;
      lines.push({ name, result: store.ingest(name, text, p ?? undefined) });
    };
    for (const f of files) {
      try {
        if (/\.zip$/i.test(f.name)) {
          const z = await JSZip.loadAsync(await f.arrayBuffer());
          for (const e of Object.values(z.files)) {
            if (!e.dir && /\.csv$/i.test(e.name)) one(e.name, await e.async('string'), f.name);
          }
        } else {
          one(f.name, await f.text());
        }
      } catch {
        lines.push({ name: f.name, result: { status: 'rejected', reason: 'ファイルを読めませんでした' } });
      }
    }
    setLog(l => [...lines, ...l]);
    setRev(r => r + 1);
    setBusy(false);
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    void addFiles([...e.dataTransfer.files]);
  };

  const checks = runChecks(store, m);
  const w = weekly(store, media, m);
  const jobs = media === 'indeed' ? indeedJobRows(store, m) : [];
  const air = media === 'air' ? airPeriodReport(store) : null;

  return (
    <>
      <header>
        <h1>採用KPI管理</h1>
        <span className="crumb">求人広告運用</span>
        <span className="sp" />
        <label className="mut">対象月{' '}
          <select value={m} onChange={e => setPicked(e.target.value)}>
            {months.map(x => <option key={x} value={x}>{monthLabel(x)}</option>)}
          </select>
        </label>
      </header>
      <main>
        <div className="banner">試作版です。取り込んだデータはこのブラウザの中だけで集計し、どこにも送信・保存しません（再読み込みで消えます）。ログインと権限は次の段階（M0）で付きます。</div>

        <h2>取り込み</h2>
        <label
          className={'drop' + (drag ? ' on' : '')}
          onDragOver={e => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
        >
          <input type="file" multiple accept=".csv,.zip" hidden onChange={e => { void addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
          <b>CSV または ZIP をここにドロップ</b>（クリックで選択）
          <div className="note">Indeed：日次・求人別・応募者／Airワーク：応募者・求人・広告。種類は列名で自動判定し、同じファイルは二重に数えません。</div>
          {busy && <div className="note">読み込み中…</div>}
        </label>
        <div className="row">
          <span className="mut">ファイル名に期間（YYYYMMDD_YYYYMMDD）がない求人別・広告別ファイルの期間</span>
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label="期間の開始" />
          〜
          <input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="期間の終了" />
        </div>
        {log.length > 0 && (
          <Table
            head={['ファイル', '種類', '結果', '行数']}
            rows={log.map(({ name, result: r }) => [
              <span className="fn">{name}</span>,
              r.status === 'rejected' ? '—' : KIND_LABEL[r.file.kind],
              r.status === 'imported' ? <span className="tag ok">取り込み</span>
                : r.status === 'duplicate' ? <span className="tag">取り込み済み（重複）</span>
                : <span className="tag er">取り込まず：{r.reason}</span>,
              r.status === 'rejected' ? '—' : f0(r.file.rowCount),
            ])}
          />
        )}

        <h2>整合チェック（{monthLabel(m)}）</h2>
        {checks.map(c => (
          <div className="chk" key={c.title}>
            <span className={'tag ' + LEVEL[c.level][0]}>{LEVEL[c.level][1]}</span>
            <div><b>{c.title}</b><div className="note">{c.detail}</div></div>
          </div>
        ))}

        <div className="row" style={{ marginTop: 26 }}>
          <div className="seg">
            {(['indeed', 'air'] as const).map(k => (
              <button key={k} aria-pressed={media === k} onClick={() => setMedia(k)}>{MEDIA_LABEL[k]}</button>
            ))}
          </div>
        </div>

        <h2>{MEDIA_LABEL[media]} 週次レポート</h2>
        {w.weeks.length === 0 ? <p className="note">この月のデータはありません。</p> : (
          <>
            <Table
              head={['週（月曜始）', '表示', 'クリック', 'CTR', '応募開始', '応募', '応募率', '費用', 'CPA']}
              rows={w.weeks.map(t => [`${t.key} 週`, f0(t.imp), f0(t.clk), pc(t.ctr), f0(t.st), f0(t.app), pc(t.ar), yen(t.cost), yen(t.cpa)])}
              foot={['月合計', f0(w.total.imp), f0(w.total.clk), pc(w.total.ctr), f0(w.total.st), f0(w.total.app), pc(w.total.ar), yen(w.total.cost), yen(w.total.cpa)]}
            />
            <p className="note">週が月をまたぐ場合は、この月に含まれる日だけを集計しています。</p>
          </>
        )}

        {media === 'indeed' && (
          <>
            <h2>求人別（クライアント×求人タイトル）</h2>
            {jobs.length === 0 ? <p className="note">この月の求人別データがありません。</p> : (
              <>
                <Table
                  head={['クライアント／求人', '表示', 'クリック', '応募', '費用', 'CPA', '名簿紐付け']}
                  rows={jobs.slice(0, 60).map(j => [
                    <span className="job"><span className="mut">{j.client}</span><br />{j.title}</span>,
                    f0(j.imp), f0(j.clk), f0(j.app), yen(j.cost), yen(j.cpa), f0(j.matched),
                  ])}
                />
                <p className="note">上位60件（費用順）。同じタイトルの求人は勤務地をまとめて集計しています。</p>
                <h2>クライアント別</h2>
                <Table head={['クライアント', '表示', 'クリック', '応募', '費用', 'CPA']} rows={clientRows(jobs).map(t => totalsCells(t))} />
              </>
            )}
          </>
        )}

        {media === 'air' && (
          <>
            <h2>広告別レポート（期間集計）</h2>
            {!air ? <p className="note">Airワークの広告別データがありません。</p> : (
              <>
                <p className="note">期間：{air.period}（日別ではない期間まとめのデータのため、月次合計・週次表には入れていません）</p>
                <Table
                  head={['キャンペーン', '表示', 'クリック', '応募', '費用', 'CPA']}
                  rows={air.rows.map(t => totalsCells(t))}
                  foot={totalsCells(air.total)}
                />
              </>
            )}
            <p className="note">Airワーク応募者（{monthLabel(m)}）：{airApplicantCount(store, m)}件 取り込み済み。</p>
          </>
        )}
      </main>
    </>
  );
}
