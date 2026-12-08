/** 職種コードタブ（M7）：コード表と版の履歴、入力状況、仮コードと確定コードの一致率、AI推定（試験運用）、表にないコード */
import { useRef, useState } from 'react';
import { AI_INPUT_FIELDS, aiItems, aiPrompt, batches, parseAiReply, type AiEstimate } from '../jobcode/ai';
import type { CodeTable } from '../metrics/jobcode';
import type { Row } from '../ingest/util';
import { askErrorText, type AskJson } from './aiSample';
import type { AiRun } from './aiRunLog';
import { nowJst } from './settings';
import { diffCodeTables, rate, type CodeTableDiff } from '../metrics/jobcode';
import type { SyncResult } from '../sync/index';
import { agreementRows, aiComparison, focusCounts } from '../views/jobcode';
import type { CodeTableVersion } from './codeTableLog';
import { f0, NA, pc, Table, Tag } from './parts';

function DiffLines({ d }: { d: CodeTableDiff }) {
  const items = [
    ...d.added.map(e => `追加：${e.code}（${e.focus}）`),
    ...d.removed.map(e => `削除：${e.code}`),
    ...d.changed.map(({ before: b, after: a }) => `変更：${a.code}` + (b.focus !== a.focus ? `（重点職種 ${b.focus}→${a.focus}）` : b.note !== a.note ? '（備考）' : '（区分）')),
  ];
  return items.length ? <ul className="note">{items.map(t => <li key={t}>{t}</li>)}</ul> : <span className="mut">差分なし</span>;
}

function AiSection({ cands, sel, table, ask, runs, onRun }: {
  cands: Row[]; sel: Row[]; table: CodeTable; ask: AskJson | null | undefined; runs: AiRun[]; onRun: (r: AiRun) => void;
}) {
  const items = aiItems(cands, sel);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const stop = useRef(false);
  const last = runs[runs.length - 1];

  async function run() {
    if (!ask) return;
    stop.current = false;
    setMsg('');
    const all: AiEstimate[] = [];
    let invalid = 0, blank = 0, failed = 0, err = '';
    const bs = batches(items);
    for (let i = 0; i < bs.length && !stop.current; i++) {
      setBusy(`推定中…（${i + 1}/${bs.length}）`);
      try {
        const r = parseAiReply(await ask(aiPrompt(table, bs[i])), bs[i], table);
        all.push(...r.estimates); invalid += r.invalid; blank += r.blank;
      } catch (e) {
        failed++; err = askErrorText(e);
        if ((e as { code?: string })?.code !== 'invalid_json') break; // 許可なし・上限などは続けない
      }
    }
    setBusy('');
    if (all.length || blank) onRun({ at: nowJst(), codeTableVersion: table.version, sent: items.length, estimates: all, invalid, blank, failedBatches: failed });
    setMsg(err);
  }

  const cmp = last ? aiComparison(cands, table, last.estimates) : null;
  const row = (label: string, a: { n: number; main: number; any: number; focus: number }) =>
    [label, f0(a.n), pc(rate(a.main, a.n)), pc(rate(a.any, a.n)), pc(rate(a.focus, a.n))];

  return (
    <>
      <h2>AI推定（試験運用・精度測定のみ）</h2>
      <p className="note">Claude に送るのは求人側の情報だけです：{AI_INPUT_FIELDS.join('・')}。候補者ID・氏名・経歴・企業名・年収・メモは送りません（候補者は送るたびに振る通し番号で指します）。推定はシートに書かず、確定コードとの一致率を測るだけです。実行のたびに、開いている人の Claude の利用枠を使います。</p>
      <div className="row">
        {busy ? (
          <><span className="mut">{busy}</span><button className="btn" onClick={() => { stop.current = true; }}>止める</button></>
        ) : (
          <button className="btn" disabled={!ask || !items.length} onClick={() => void run()}>AI推定を実行（{items.length}人分）</button>
        )}
        {last && <span className="mut">前回 {last.at.replace('T', ' ').slice(0, 16)}（{last.codeTableVersion}）</span>}
      </div>
      {ask === null && <p className="note">このページから Claude を使えません（Claude のアーティファクトとして開くと使えます）。</p>}
      {!items.length && <p className="note">応募求人コード・返信求人・選考の求人名のどれかが入っている候補者がいません。</p>}
      {msg && <p className="note">{msg}</p>}
      {last && cmp && (
        <>
          <p className="note">前回の結果：送った {f0(last.sent)}人／推定あり {f0(last.estimates.length)}人／判断できない {f0(last.blank)}人／読み取れなかった {f0(last.invalid)}件{last.failedBatches ? `／失敗した回 ${last.failedBatches}` : ''}。比べるのは、AI推定と確定コード（主）の両方がある人です（仮コードも同じ人で数えます）。</p>
          <Table className="stack" head={['推定のしかた', '比べた人数', '主が一致', '確定（主・副）のどれかと一致', '重点職種が一致']} rows={[
            row('AI推定', cmp.ai),
            row(`AI推定（確からしさ ${cmp.high} 以上だけ）`, cmp.aiHigh),
            row('仮コード（同じ人）', cmp.provisional),
          ]} />
          <p className="note">本番に使う一致率の基準は未決事項7です。件数が少ないうちは率がぶれます（数百件たまってから判断する予定）。</p>
        </>
      )}
    </>
  );
}

export default function JobCodeView({ sync, history, ask, aiRuns, onAiRun }: {
  sync: SyncResult | null; history: CodeTableVersion[]; ask?: AskJson | null; aiRuns: AiRun[]; onAiRun: (r: AiRun) => void;
}) {
  if (!sync) return <p className="note">「取り込み・同期」タブでCA別シートを読み込むと表示します。</p>;
  const t = sync.codeTable;
  if (!t) return <p className="note">どのCA別ファイルからも職種コードタブを読めませんでした（外部提出の職種別はシートの「重点職種（確定）」列で数えます）。</p>;
  const cands = sync.snapshot.candidates;
  const cas = sync.status.map(s => s.ca);
  const rows = agreementRows(cands, t, cas);
  const unknown = sync.issues.filter(i => i.message === 'コード表にないコードです');
  const hist = [...history].reverse();

  return (
    <>
      <h2>職種コード表</h2>
      <p className="note">使っている版 <b>{t.version}</b>（{t.entries.length}コード）。CA別ファイルの「職種コード」タブを読み、いちばん多くのファイルと同じ版を使います。外部提出の職種別もこの版で数え、提出物に版を書きます。</p>
      <Table head={['CA', '版', 'コード数', '状態']} rows={sync.codeTables.map(c => [
        c.ca, c.version ?? NA, f0(c.codes),
        !c.version ? <Tag level="er">読めませんでした</Tag>
          : c.version !== t.version ? <Tag level="wn">ほかのファイルと違う</Tag>
          : c.problems.length ? <Tag level="wn">{c.problems.map(p => `${p.row}行目：${p.message}`).join('／')}</Tag>
          : <Tag level="ok">OK</Tag>,
      ])} />

      <h2>入力状況と一致率</h2>
      <p className="note">仮コード（主）＝後内さんがエントリー時に付けたもの、確定コード＝CAが付けたもの。一致率は両方ある候補者で数えます。AI推定を試すときは、同じ物差しでこの仮コードの一致率と比べます。</p>
      <Table className="stack" head={['', '候補者', '仮コードあり', '確定コードあり', '比べた人数', '主が一致', '確定（主・副）のどれかと一致', '重点職種が一致']}
        rows={rows.map(r => [r.label, f0(r.cov.candidates), f0(r.cov.provisional), f0(r.cov.confirmed), f0(r.ag.n),
          pc(rate(r.ag.main, r.ag.n)), pc(rate(r.ag.any, r.ag.n)), pc(rate(r.ag.focus, r.ag.n))])} />

      <AiSection cands={cands} sel={sync.snapshot.selections} table={t} ask={ask} runs={aiRuns} onRun={onAiRun} />

      <h2>重点職種別の人数（確定コード（主））</h2>
      <Table head={['重点職種', '人数']} rows={focusCounts(cands, t).map(r => [r.focus, f0(r.n)])} />

      <h2>コード表にないコード（{unknown.length}件）</h2>
      {unknown.length === 0 ? <p className="note">ありません。</p> : (
        <Table className="l" head={['CA', '候補者ID', '列']} rows={unknown.map(u => [u.ca, u.id, u.column])} />
      )}

      <h2>版の履歴</h2>
      <p className="note">同期で初めて見た版を記録します（このブラウザに保存。M0 でDBに移します）。</p>
      <Table className="stack l" head={['版', '初めて見た日時', 'コード数', '前の版からの変更']} rows={hist.map((v, i) => [
        v.version, v.seenAt.replace('T', ' ').slice(0, 16), f0(v.entries.length),
        hist[i + 1] ? <DiffLines d={diffCodeTables(hist[i + 1], v)} /> : <span className="mut">最初の記録</span>,
      ])} />

      <h2>コード一覧（{t.version}）</h2>
      <Table className="stack l" head={['コード', '大区分', '小区分', '重点職種', '備考']} rows={t.entries.map(e => [e.code, e.major, e.minor, e.focus, e.note || NA])} />
    </>
  );
}
