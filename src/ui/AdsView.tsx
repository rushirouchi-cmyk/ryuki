/** 求人広告運用ビュー（M2） */
import { useState } from 'react';
import type { IngestStore } from '../ingest/store';
import {
  airApplicantCount, airPeriodReport, clientRows, indeedJobRows, MEDIA_LABEL, weekly, type MediaKey, type TotalsRow,
} from '../views/ads';
import { f0, monthLabel, pc, Table, yen } from './parts';

const totalsCells = (t: TotalsRow) => [t.key, f0(t.imp), f0(t.clk), f0(t.app), yen(t.cost), yen(t.cpa)];

export default function AdsView({ store, m }: { store: IngestStore; m: string }) {
  const [media, setMedia] = useState<MediaKey>('indeed');
  const w = weekly(store, media, m);
  const jobs = media === 'indeed' ? indeedJobRows(store, m) : [];
  const air = media === 'air' ? airPeriodReport(store) : null;
  return (
    <>
      <div className="row">
        <div className="seg">
          {(['indeed', 'air'] as const).map(k => (
            <button key={k} aria-pressed={media === k} onClick={() => setMedia(k)}>{MEDIA_LABEL[k]}</button>
          ))}
        </div>
      </div>
      <h2>{MEDIA_LABEL[media]} 週次レポート（{monthLabel(m)}）</h2>
      {w.weeks.length === 0 ? <p className="note">この月のデータはありません。CSVは「取り込み・同期」タブから入れます。</p> : (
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
              <Table head={['クライアント', '表示', 'クリック', '応募', '費用', 'CPA']} rows={clientRows(jobs).map(totalsCells)} />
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
              <Table head={['キャンペーン', '表示', 'クリック', '応募', '費用', 'CPA']} rows={air.rows.map(totalsCells)} foot={totalsCells(air.total)} />
            </>
          )}
          <p className="note">Airワーク応募者（{monthLabel(m)}）：{airApplicantCount(store, m)}件 取り込み済み。</p>
        </>
      )}
    </>
  );
}
