/** 外部提出（M5）：期間と切り口を選んで確認 → スナップショットに固定 → xlsx / PDF。表示と操作だけ */
import { useMemo, useState } from 'react';
import type { CodeTable } from '../metrics/jobcode';
import type { HrOptions } from '../metrics/hr';
import { DIMENSION_LABEL, periodLabel, quarterOf, type Dimension, type Period } from '../metrics/report';
import { buildSnapshot, diffCells, localReportStore, metaLines, tableOf, type ExportRecord, type ReportSnapshot } from '../report/snapshot';
import { snapshotXlsx, xlsxName } from '../report/xlsx';
import type { Snapshot } from '../sync/events';
import { saveFile } from './download';
import { monthLabel } from './parts';
import { snapshotPdf, pdfName } from './reportPdf';
import { ANON, nowJst } from './settings';

const store = localReportStore;

function SnapTable({ s }: { s: ReportSnapshot }) {
  const t = tableOf(s);
  return (
    <div className="wrap">
      <table>
        <thead><tr>{t.head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>
          {t.rows.length === 0 && <tr><td colSpan={t.head.length} className="mut">該当なし</td></tr>}
          {t.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={/^(1〜4|非表示)$/.test(c) ? 'mut' : ''}>{c}</td>)}</tr>)}
          <tr className="tot">{t.total.map((c, j) => <td key={j}>{c}</td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}

export default function ReportView({ snapshot, opt, months, m, codeTable }: {
  snapshot: Snapshot | null; opt: Required<HrOptions>; months: string[]; m: string; codeTable?: CodeTable;
}) {
  const [kind, setKind] = useState<Period['kind']>('month');
  const [pm, setPm] = useState(m);
  const [pq, setPq] = useState(quarterOf(m));
  const [dim, setDim] = useState<Dimension>('channel');
  const [showCompany, setShowCompany] = useState(false);
  const [snaps, setSnaps] = useState<ReportSnapshot[]>(() => store.snapshots());
  const [exps, setExps] = useState<ExportRecord[]>(() => store.exports());
  const [openId, setOpenId] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const quarters = useMemo(() => [...new Set(months.map(quarterOf))], [months]);
  const period: Period = kind === 'month' ? { kind, key: months.includes(pm) ? pm : m } : { kind, key: quarters.includes(pq) ? pq : quarters[quarters.length - 1] };

  if (!snapshot) return <p className="note">人材紹介のデータがまだありません。「取り込み・同期」タブでCA別シートを読み込んでください。</p>;

  const make = (at: string, seq: number, p = period, d = dim, sc = showCompany, supersedes?: string) =>
    buildSnapshot({ cands: snapshot.candidates, sel: snapshot.selections, period: p, dimension: d, showCompany: sc, opt, by: ANON, at, seq, supersedes, codeTable });
  const seqOf = (at: string) => snaps.filter(s => s.createdAt.slice(0, 10) === at.slice(0, 10)).length + 1;
  const preview = make(nowJst(), 0);

  const create = (supersedes?: ReportSnapshot) => {
    const at = nowJst();
    const s = supersedes
      ? make(at, seqOf(at), supersedes.period, supersedes.dimension, supersedes.showCompany, supersedes.id)
      : make(at, seqOf(at));
    setSnaps([...store.addSnapshot(s)]);
    setOpenId(s.id);
    setMsg(`スナップショット ${s.id} を作りました。この数字は今後データや定義が変わっても動きません。`);
  };

  const exportAs = async (s: ReportSnapshot, format: 'xlsx' | 'pdf') => {
    setBusy(true); setMsg('');
    try {
      const filename = format === 'xlsx' ? xlsxName(s) : pdfName(s);
      const data = format === 'xlsx' ? await snapshotXlsx(s) : await snapshotPdf(s);
      const r = await saveFile(filename, data);
      const label = { saved: '保存しました', declined: '保存を取りやめました', unavailable: 'この画面ではファイルを保存できません', error: '保存できませんでした（少し待ってからもう一度）' }[r];
      setExps([...store.addExport({ at: nowJst(), by: ANON, snapshotId: s.id, format, filename, result: label })]);
      setMsg(`${filename}：${label}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '出力に失敗しました');
    } finally { setBusy(false); }
  };

  const open = snaps.find(s => s.id === openId);
  const reDiff = open ? diffCells(open, make(nowJst(), 0, open.period, open.dimension, open.showCompany)) : 0;

  return (
    <>
      <div className="banner">外部提出用です。本番では管理者だけが開けます（M0 でDB側の権限を付けます）。氏名は出さず、少ない件数は伏せます。</div>
      <h2>条件</h2>
      <div className="form">
        <label>期間の単位
          <select value={kind} onChange={e => setKind(e.target.value as Period['kind'])}>
            <option value="month">月</option><option value="quarter">四半期</option>
          </select>
        </label>
        {kind === 'month'
          ? <label>月<select value={period.key} onChange={e => setPm(e.target.value)}>{[...months].reverse().map(x => <option key={x} value={x}>{monthLabel(x)}</option>)}</select></label>
          : <label>四半期<select value={period.key} onChange={e => setPq(e.target.value)}>{[...quarters].reverse().map(q => <option key={q} value={q}>{periodLabel({ kind: 'quarter', key: q })}</option>)}</select></label>}
        <label>切り口
          <select value={dim} onChange={e => setDim(e.target.value as Dimension)}>
            {(Object.keys(DIMENSION_LABEL) as Dimension[]).map(d => <option key={d} value={d}>{DIMENSION_LABEL[d]}</option>)}
          </select>
        </label>
        {dim === 'placement' && (
          <label className="chk"><span><input type="checkbox" checked={showCompany} onChange={e => setShowCompany(e.target.checked)} /> 企業名も出す</span></label>
        )}
      </div>

      <h2>確認（{preview.periodLabel}・{preview.dimensionLabel}）</h2>
      <SnapTable s={preview} />
      <p className="note">
        この表はまだ固定されていません。提出する数字は「スナップショットを作る」で固定し、そこから xlsx・PDF を出します。
        「1〜4」は件数が1〜4、「非表示」は少数のため伏せた値です（合計から逆算できないよう、次に小さい値も伏せることがあります）。
        {dim === 'placement' && !showCompany && ' 決定先求人は求人名だけを出しています。'}
      </p>
      <div className="form"><button className="btn" onClick={() => create()}>この内容でスナップショットを作る</button></div>
      {msg && <div className="banner">{msg}</div>}

      <h2>スナップショット</h2>
      {snaps.length === 0 ? <p className="note">まだありません。</p> : (
        <div className="wrap">
          <table className="l">
            <thead><tr><th>ID</th><th>作成日時</th><th>期間</th><th>切り口</th><th>定義の版</th><th>操作</th></tr></thead>
            <tbody>
              {[...snaps].reverse().map(s => (
                <tr key={s.id} className={s.id === openId ? 'sel' : ''}>
                  <td>{s.id}{s.supersedes && <div className="mut sm">{s.supersedes} の再計算版</div>}</td>
                  <td>{s.createdAt.replace('T', ' ').slice(0, 16)}</td>
                  <td>{s.periodLabel}</td>
                  <td>{s.dimensionLabel}{s.showCompany ? '（企業名あり）' : ''}</td>
                  <td>{s.definitionVersion}</td>
                  <td className="ops">
                    <button className="btn g" onClick={() => setOpenId(s.id === openId ? '' : s.id)}>{s.id === openId ? '閉じる' : '表示'}</button>
                    <button className="btn g" disabled={busy} onClick={() => void exportAs(s, 'xlsx')}>xlsx</button>
                    <button className="btn g" disabled={busy} onClick={() => void exportAs(s, 'pdf')}>PDF</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <>
          <h2>{open.id}（固定済みの数字）</h2>
          <SnapTable s={open} />
          <dl className="meta">{metaLines(open).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          {reDiff > 0 ? (
            <p className="note">
              今のデータ・定義で作り直すと {reDiff} か所が変わります。提出済みの数字はこのまま残し、作り直す場合は別の版になります。{' '}
              <button className="btn g" onClick={() => create(open)}>再計算して新しい版を作る</button>
            </p>
          ) : <p className="note">今のデータ・定義で作り直しても同じ数字です。</p>}
        </>
      )}

      <h2>出力の記録</h2>
      {exps.length === 0 ? <p className="note">まだありません。</p> : (
        <div className="wrap">
          <table className="l">
            <thead><tr><th>日時</th><th>操作者</th><th>スナップショット</th><th>形式</th><th>ファイル名</th><th>結果</th></tr></thead>
            <tbody>
              {[...exps].reverse().map((e, i) => (
                <tr key={i}><td>{e.at.replace('T', ' ').slice(0, 16)}</td><td>{e.by}</td><td>{e.snapshotId}</td><td>{e.format}</td><td>{e.filename}</td><td>{e.result}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="note">スナップショットと出力の記録は追記だけで、消したり書き換えたりしません。今はこのブラウザにだけ保存されます（M0 でDBに移します）。</p>
    </>
  );
}
