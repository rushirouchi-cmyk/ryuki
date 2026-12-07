/** 全体進捗（表紙）と人材紹介（CA別）のビュー（M3） */
import { useState } from 'react';
import type { HrMetrics, HrOptions } from '../metrics/hr';
import type { CostFn, RateFn } from '../metrics/channel';
import { total } from '../metrics/ad';
import type { IngestStore } from '../ingest/store';
import type { Snapshot } from '../sync/events';
import { SOURCES } from '../sync/sources';
import { mediaRows, START_MONTH } from '../views/ads';
import { caView, coverView, DEFAULT_MARGIN_RATES } from '../views/hr';
import { costBasis } from '../metrics/margin';
import type { Settings } from './settings';
import { Card, f0, monthLabel, NA, pc, Table, yen } from './parts';

const METRIC_HEAD = ['面談人数', '着座率', '推薦率', '3社以上推薦率', '書類通過率', '内定率', '承諾率', '入社', '売上'];
const metricCells = (h: HrMetrics) => [
  f0(h.meet), h.hasMeetCols ? pc(h.meetRate) : NA, pc(h.recRate), pc(h.rec3Rate), pc(h.passRate),
  pc(h.offerRate), pc(h.acceptRate), f0(h.joins), yen(h.sales * 10000),
];

function NoData() {
  return <p className="note">人材紹介のデータがまだありません。「取り込み・同期」タブでCA別シートを読み込んでください。</p>;
}

export function CoverView({ store, snapshot, m, opt, costFn, rateFn, settings }: {
  store: IngestStore; snapshot: Snapshot | null; m: string; opt: HrOptions; costFn: CostFn; rateFn: RateFn; settings: Settings;
}) {
  const ad = total([...mediaRows(store, 'indeed', m), ...mediaRows(store, 'air', m)]);
  const v = snapshot ? coverView(snapshot, m, opt, costFn, rateFn) : null;
  const h = v?.total;
  const cost = v ? v.channels.reduce((a, r) => a + r.cur.cost, 0) : ad.cost;
  const gross = h ? h.sales * 10000 - cost : null;
  const cell = (o: { meet: number; joins: number; salesYen: number; cost: number; gross: number; grossRate: number | null }) =>
    [f0(o.meet), f0(o.joins), yen(o.salesYen), yen(o.cost), yen(o.gross), pc(o.grossRate)];
  return (
    <>
      <h2>{monthLabel(m)} 全体サマリー</h2>
      <div className="cards">
        <Card label="応募数（広告）" value={f0(ad.app)} sub={<>CPA {yen(ad.app ? ad.cost / ad.app : null)}</>} />
        <Card label="面談人数" value={h ? f0(h.meet) : NA} sub="初回面談日が当月" />
        <Card label="着座率" value={h?.hasMeetCols ? pc(h.meetRate) : NA} sub="着座÷面談日程確定" />
        <Card label="推薦率" value={h ? pc(h.recRate) : NA} sub={h ? <>3社以上 {pc(h.rec3Rate)}</> : undefined} />
        <Card label="内定数" value={h ? f0(h.offers) : NA} sub={h ? <>内定率 {pc(h.offerRate)}</> : undefined} />
        <Card label="売上（入社月）" value={h ? yen(h.sales * 10000) : NA} sub={h?.stdUsed ? `標準料率の仮置き ${h.stdUsed}件` : undefined} />
        <Card label="粗利（暫定）" value={yen(gross)} sub={h && h.sales > 0 && gross != null ? <>粗利率 {pc(gross / (h.sales * 10000))}</> : '売上 − 流入元コスト'} />
      </div>

      <h2>集客〜決定のファネル</h2>
      {!h ? <NoData /> : (
        <>
          <Table
            head={['表示', 'クリック', '応募', '面談', '推薦（1社以上）', '書類通過', '初回面接', '内定', '承諾', '入社']}
            rows={[[f0(ad.imp), f0(ad.clk), f0(ad.app), f0(h.meet), f0(h.rec1), f0(h.passed), f0(h.itv), f0(h.offers), f0(h.accepted), f0(h.joins)]]}
          />
          <p className="note">集客（表示〜応募）は広告の期間集計、面談以降は各日付の発生月で数えています。</p>
        </>
      )}

      {v && (
        <>
          <h2>CA別（{monthLabel(m)}）</h2>
          <Table head={['担当', ...METRIC_HEAD]} rows={v.byCa.map(r => [r.owner, ...metricCells(r)])} foot={['合計', ...metricCells(v.total)]} />

          <h2>流入元別の決定と粗利</h2>
          <div className="wrap">
            <table>
              <thead>
                <tr><th rowSpan={2}>流入元</th><th colSpan={7} className="c">{monthLabel(m)}</th><th colSpan={6} className="c">累計（{monthLabel(START_MONTH)}〜）</th></tr>
                <tr>{[0, 1].flatMap(k => [...(k ? [] : ['コストの出し方']), '面談', '入社', '売上', 'コスト', '粗利', '粗利率'].map(x => <th key={k + x}>{x}</th>))}</tr>
              </thead>
              <tbody>
                {v.channels.map(r => <tr key={r.ch}><td>{r.ch}</td>{[costBasis(r.ch, m, settings.rates, settings.costs, DEFAULT_MARGIN_RATES), ...cell(r.cur), ...cell(r.cum)].map((c, i) => <td key={i}>{c}</td>)}</tr>)}
              </tbody>
            </table>
          </div>
          <p className="note">
            決定は流入元（最初の接点）に紐付け、売上は入社月で計上します。コストは Indeed・Airワークが広告費（取り込んだCSV）、
            ビズリーチ・オープンワーク・リファラルは設定の粗利率（月別の上書き → 標準の順）から「売上×(1−粗利率)」で出し、
            率がない月は設定の実費を使います。累計は月ごとに出したコストの合計です。人件費・返戻金は未対応です。
            流入元が空の候補者：{v.unsetChannel}人（「未設定」の行）。
          </p>
        </>
      )}
    </>
  );
}

export function CaViews({ snapshot, m, opt, today }: { snapshot: Snapshot | null; m: string; opt: HrOptions; today: string }) {
  const [ca, setCa] = useState(SOURCES[0].ca);
  if (!snapshot) return <NoData />;
  const v = caView(snapshot, ca, m, opt, today);
  const h = v.metrics;
  return (
    <>
      <div className="row">
        <div className="seg">
          {SOURCES.map(s => <button key={s.ca} aria-pressed={ca === s.ca} onClick={() => setCa(s.ca)}>{s.ca}</button>)}
        </div>
      </div>
      <h2>{ca}さん {monthLabel(m)}</h2>
      <div className="cards">
        <Card label="面談人数" value={f0(h.meet)} />
        <Card label="着座率" value={h.hasMeetCols ? pc(h.meetRate) : NA} />
        <Card label="推薦率" value={pc(h.recRate)} sub={<>3社以上 {pc(h.rec3Rate)}</>} />
        <Card label="書類通過率" value={pc(h.passRate)} sub="暫定：初回面接日あり" />
        <Card label="内定率" value={pc(h.offerRate)} sub={<>承諾率 {pc(h.acceptRate)}</>} />
        <Card label="売上（入社月）" value={yen(h.sales * 10000)} sub={`入社 ${h.joins}件`} />
      </div>

      <h2>要対応（{v.alerts.length}件）</h2>
      {v.alerts.length === 0 ? <p className="note">入力漏れ・期限切れはありません。</p> : (
        <Table className="l" head={['候補者ID', '内容', '日付']} rows={v.alerts.map(a => [a.id, a.kind, a.date || NA])} />
      )}

      <h2>進行中の選考（{v.selections.length}件）</h2>
      {v.selections.length === 0 ? <p className="note">進行中の選考はありません。</p> : (
        <Table className="stack l" head={['候補者ID', '企業名', '求人名', 'ステージ', '次回面接日', '次の一手の期限']}
          rows={v.selections.map(s => [s.id, s.client, <span className="job">{s.job}</span>, s.stage, s.nextInterview || NA, s.due || NA])} />
      )}

      <h2>担当候補者（{v.candidates.length}人）</h2>
      <Table className="stack l" head={['候補者ID', '流入元', '初回面談日', '活動状況', '次回接点日', '面談日程確定日', '面談結果', '進行中の選考']}
        rows={v.candidates.map(c => [c.id, c.channel, c.firstMeeting || NA, c.activity || NA, c.nextContact || NA, c.scheduled || NA, c.result || NA, f0(c.open)])} />
      <p className="note">氏名は表示しません（候補者IDで照合してください）。メモ・現職会社名・次回アクションはシートだけにあり、このシステムには取り込みません。</p>
    </>
  );
}
