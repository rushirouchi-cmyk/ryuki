/** 取り込み（CSV）とシート同期 */
import { useState, type DragEvent } from 'react';
import { runChecks, type CheckLevel } from '../ingest/checks';
import type { FileKind } from '../ingest/detect';
import type { IngestStore } from '../ingest/store';
import { ingestFiles, type LogLine } from '../ingest/files';
import type { Period } from '../ingest/util';
import type { SyncResult } from '../sync/index';
import type { StageEvent } from '../sync/events';
import { f0, monthLabel, NA, Table, Tag } from './parts';

const KIND_LABEL: Record<FileKind, string> = {
  indeed_daily: 'Indeed 日次', indeed_jobs: 'Indeed 求人別', indeed_applicants: 'Indeed 応募者',
  air_ads: 'Airワーク 広告別', air_jobs: 'Airワーク 求人別', air_applicants: 'Airワーク 応募者', unknown: '不明',
};
const LEVEL: Record<CheckLevel, ['ok' | 'wn' | 'er', string]> = { ok: ['ok', 'OK'], warn: ['wn', '確認'], error: ['er', '不一致'] };
const EVENT_LABEL: Record<StageEvent['type'], string> = {
  first_meeting: '初回面談日', meeting_scheduled: '面談日程確定', meeting_planned: '面談予定日', meeting_result: '面談結果',
  proposed: '提案', recommended: '推薦', first_interview: '初回面接', offer: '内定', accepted: '承諾', joined: '入社', stage: 'ステージ',
};

export type { LogLine };

export interface DriveState { canDrive: boolean | null; loading: boolean; at: string; error: string; files: number; onLoad: () => void; folderName: string; folderUrl: string }

export default function ImportView({ store, m, onIngested, log, setLog, canSync, syncing, onSync, sync, events, drive }: {
  store: IngestStore; m: string; onIngested: () => void; log: LogLine[]; setLog: (f: (l: LogLine[]) => LogLine[]) => void;
  canSync: boolean | null; syncing: boolean; onSync: () => void; sync: SyncResult | null; events: StageEvent[]; drive: DriveState;
}) {
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  async function addFiles(files: File[]) {
    setBusy(true);
    const manual: Period | undefined = from && to ? { from, to } : undefined;
    const lines = await ingestFiles(store, files.map(f => ({ name: f.name, data: () => f.arrayBuffer() })), manual);
    setLog(l => [...lines, ...l]);
    onIngested();
    setBusy(false);
  }
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); void addFiles([...e.dataTransfer.files]); };
  const checks = runChecks(store, m);
  const errors = sync?.issues.filter(i => i.level === 'error') ?? [];
  const warns = sync?.issues.filter(i => i.level === 'warn') ?? [];

  return (
    <>
      <h2>人材紹介：CA別シートの同期</h2>
      <div className="row">
        <button className="btn" disabled={!canSync || syncing} onClick={onSync}>{syncing ? '読み込み中…' : 'シートを読み込む'}</button>
        {sync && <span className="mut">最終読み込み {sync.at.slice(0, 16).replace('T', ' ')}</span>}
      </div>
      {canSync === false && <p className="note">この画面からはGoogleスプレッドシートを読めません（Claudeのアーティファクトとして開き、Google Sheets コネクタを許可すると読めます。本番ではサーバー側で同期します）。</p>}
      {canSync === null && <p className="note">Google Sheets コネクタを確認しています…</p>}
      <p className="note">読むのは候補者ID・担当者・流入元・日付・面談結果・年収・選考の企業／求人／ステージなど、決めた列だけです。氏名・現職会社名・メモ・次回アクション・次の一手の列は読みません。</p>
      {sync && (
        <>
          <Table head={['CA', '状態', '候補者', '選考']} rows={sync.status.map(s => [
            s.ca, s.ok ? <Tag level="ok">読み込み</Tag> : <Tag level="er">読めませんでした（前回の値を表示）</Tag>, f0(s.candidates), f0(s.selections),
          ])} />
          <h2>取り込まなかった行（{errors.length}件）</h2>
          {errors.length === 0 ? <p className="note">ありません。</p> : (
            <Table className="stack l" head={['CA', 'シート', '行', '候補者ID', '列', '内容']} rows={errors.map(i => [i.ca, i.sheet, i.row || NA, i.id || NA, i.column, i.message])} />
          )}
          {warns.length > 0 && (
            <>
              <h2>直してほしい入力（{warns.length}件・取り込みはしています）</h2>
              <Table className="stack l" head={['CA', 'シート', '行', '候補者ID', '列', '内容']} rows={warns.map(i => [i.ca, i.sheet, i.row || NA, i.id || NA, i.column, i.message])} />
            </>
          )}
          <h2>出来事（イベント）</h2>
          <p className="note">前回の読み込みから変わった列を、出来事として記録します（この画面を開いている間の記録。DBへの保存はM0以降）。今回の追加 {sync.added.length}件／記録 {events.length}件。</p>
          {events.length > 0 && (
            <Table className="stack l" head={['発生日', '候補者ID', '選考', '出来事', '値', '入力者']}
              rows={[...events].reverse().slice(0, 100).map(e => [e.occurredAt, e.candidateId, e.selectionKey ? e.selectionKey.split('|').slice(1).join('／') : NA, EVENT_LABEL[e.type], e.value || '（空に変更）', e.enteredBy])} />
          )}
        </>
      )}

      <h2>求人広告：CSVの取り込み</h2>
      <div className="row">
        <button className="btn" disabled={!drive.canDrive || drive.loading} onClick={drive.onLoad}>{drive.loading ? '読み込み中…' : 'Driveフォルダから読み込む'}</button>
        <a href={drive.folderUrl} target="_blank" rel="noreferrer">「{drive.folderName}」を開く</a>
        {drive.at && <span className="mut">最終読み込み {drive.at}（{drive.files}ファイル）</span>}
      </div>
      {drive.error && <p className="note">{drive.error}</p>}
      {drive.canDrive === false && <p className="note">この画面からは Google Drive を読めません（Claudeのアーティファクトとして開き、Google Drive コネクタを許可すると、開いたときに自動で読みます）。下にドロップしても取り込めます。</p>}
      <p className="note">Indeed・Airワークから落としたCSV（ZIPのままでも可）をこのフォルダに置くと、ページを開いたときと平日朝の定期処理で読みます。読んだファイルは移動しません（同じ中身は二重に数えません）。</p>
      <label className={'drop' + (drag ? ' on' : '')} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
        <input type="file" multiple accept=".csv,.zip" hidden onChange={e => { void addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <b>CSV または ZIP をここにドロップ</b>（クリックで選択）
        <div className="note">Indeed：日次・求人別・応募者／Airワーク：応募者・求人・広告。種類は列名で自動判定し、同じファイルは二重に数えません。</div>
        {busy && <div className="note">読み込み中…</div>}
      </label>
      <div className="row">
        <span className="mut">ファイル名に期間（YYYYMMDD_YYYYMMDD）がない求人別・広告別ファイルの期間</span>
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label="期間の開始" />〜
        <input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="期間の終了" />
      </div>
      {log.length > 0 && (
        <Table head={['ファイル', '種類', '結果', '行数']} rows={log.map(({ name, result: r }) => [
          <span className="fn">{name}</span>,
          r.status === 'rejected' ? NA : KIND_LABEL[r.file.kind],
          r.status === 'imported' ? <Tag level="ok">取り込み</Tag> : r.status === 'duplicate' ? <Tag level="">取り込み済み（重複）</Tag> : <Tag level="er">取り込まず：{r.reason}</Tag>,
          r.status === 'rejected' ? NA : f0(r.file.rowCount),
        ])} />
      )}
      <h2>整合チェック（{monthLabel(m)}）</h2>
      {checks.map(c => (
        <div className="chk" key={c.title}><Tag level={LEVEL[c.level][0]}>{LEVEL[c.level][1]}</Tag><div><b>{c.title}</b><div className="note">{c.detail}</div></div></div>
      ))}
    </>
  );
}
