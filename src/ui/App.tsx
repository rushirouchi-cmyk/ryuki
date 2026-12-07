'use client';
/**
 * 採用KPI管理（試作）。全体進捗／人材紹介／求人広告運用／取り込み・同期／設定。
 * データはこのブラウザのメモリ上だけに置く（保存・ログイン・権限は M0 以降）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { IngestStore } from '../ingest/store';
import type { Channel } from '../metrics/channel';
import { total } from '../metrics/ad';
import { makeCostFn, makeRateFn } from '../metrics/margin';
import { EventLog, syncAll, type Snapshot, type SyncResult } from '../sync/index';
import type { SheetReader, SheetWriter } from '../sync/sources';
import { mediaRows, monthOptions } from '../views/ads';
import { DEFAULT_MARGIN_RATES } from '../views/hr';
import AdsView from './AdsView';
import { CaViews, CoverView } from './HrViews';
import ImportView, { type LogLine } from './ImportView';
import { monthLabel, todayJst } from './parts';
import { fromLog, localStore, type ChangeEntry } from './settings';
import SettingsView from './SettingsView';
import ReportView from './ReportView';
import CrmView from './CrmView';

const TABS = [['all', '全体進捗'], ['hr', '人材紹介'], ['crm', '顧客管理'], ['ad', '求人広告運用'], ['imp', '取り込み・同期'], ['rep', '外部提出'], ['set', '設定']] as const;
type Tab = (typeof TABS)[number][0];

/** reader：シートを読む関数。null＝読めない、undefined＝確認中 */
export default function App({ reader, writer = null }: { reader?: SheetReader | null; writer?: SheetWriter | null }) {
  const store = useRef(new IngestStore()).current;
  const events = useRef(new EventLog()).current;
  const [rev, setRev] = useState(0);
  const [tab, setTab] = useState<Tab>('all');
  const [picked, setPicked] = useState('');
  const [log, setLog] = useState<LogLine[]>([]);
  const [changes, setChanges] = useState<ChangeEntry[]>(() => localStore.load());
  const settings = useMemo(() => fromLog(changes), [changes]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [sync, setSync] = useState<SyncResult | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncErr, setSyncErr] = useState('');
  const today = todayJst();

  const months = useMemo(() => monthOptions(store, today.slice(0, 7)), [store, rev, today]);
  // 既定の対象月：データがある最新の月（なければ今月）
  const latest = useMemo(() => {
    const ds = [...store.indeedDaily.keys(), ...(snapshot?.candidates.map(c => c['初回面談日'] ?? '') ?? [])].filter(Boolean).sort();
    return ds.pop()?.slice(0, 7);
  }, [store, rev, snapshot]);
  const monthsAsc = useMemo(() => [...months].reverse(), [months]);
  const m = picked && months.includes(picked) ? picked : latest && months.includes(latest) ? latest : months[0];
  const opt = { stdRate: settings.stdRate, offerDenom: settings.offerDenom };
  const adCost = (ch: Channel, mm: string) =>
    ch === 'Indeed' ? total(mediaRows(store, 'indeed', mm)).cost : ch === 'Airワーク' ? total(mediaRows(store, 'air', mm)).cost : 0;
  const costFn = makeCostFn(settings.costs, adCost);
  const rateFn = makeRateFn(settings.rates, DEFAULT_MARGIN_RATES);

  const appendSettings = (es: ChangeEntry[]) => { if (es.length) setChanges([...localStore.append(es)]); };

  async function runSync() {
    if (!reader) return;
    setSyncing(true);
    setSyncErr('');
    try {
      const at = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19) + '+09:00';
      const r = await syncAll(reader, snapshot ?? { candidates: [], selections: [] }, events, at);
      setSync(r);
      setSnapshot(r.snapshot);
      if (r.status.every(s => !s.ok)) setSyncErr('どのシートも読めませんでした。Google Sheets コネクタの許可を確認してください。');
    } catch (e) {
      setSyncErr(e instanceof Error ? e.message : '読み込みに失敗しました');
    } finally {
      setSyncing(false);
    }
  }
  // 開いたときに一度だけ自動で読む
  const auto = useRef(false);
  useEffect(() => {
    if (reader && !auto.current) { auto.current = true; void runSync(); }
  }, [reader]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <header>
        <h1>採用KPI管理</h1>
        <nav role="tablist">
          {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </nav>
        <span className="sp" />
        <label className="mut">対象月{' '}
          <select value={m} onChange={e => setPicked(e.target.value)}>
            {months.map(x => <option key={x} value={x}>{monthLabel(x)}</option>)}
          </select>
        </label>
      </header>
      <main>
        <div className="banner">試作版です。取り込んだデータはこのブラウザの中だけで集計し、保存しません（再読み込みで消えます。設定と変更履歴だけはこのブラウザに保存します。顧客管理タブで保存した内容はCA別シートに書き込みます）。ログインと権限は M0 で付きます。</div>
        {syncErr && <div className="banner er">{syncErr}</div>}
        {tab === 'all' && <CoverView store={store} snapshot={snapshot} m={m} opt={opt} costFn={costFn} rateFn={rateFn} settings={settings} />}
        {tab === 'hr' && <CaViews snapshot={snapshot} m={m} opt={opt} today={today} />}
        {tab === 'crm' && <CrmView snapshot={snapshot} reader={reader} writer={writer} today={today} refresh={runSync} />}
        {tab === 'ad' && <AdsView store={store} m={m} />}
        {tab === 'imp' && (
          <ImportView store={store} m={m} onIngested={() => setRev(r => r + 1)} log={log} setLog={setLog}
            canSync={reader === undefined ? null : !!reader} syncing={syncing} onSync={() => void runSync()} sync={sync} events={events.events} />
        )}
        {tab === 'rep' && <ReportView snapshot={snapshot} opt={opt} months={monthsAsc} m={m} />}
        {tab === 'set' && <SettingsView s={settings} months={monthsAsc} append={appendSettings} />}
      </main>
    </>
  );
}
