/**
 * 人材紹介ビュー（表紙＝全体、CA別の顧客管理）の表データ。計算式は src/metrics/ を使う。
 * 氏名は持たないので、候補者は候補者IDで表示する（氏名は顧客管理画面だけ。D-38）。
 */
import { channelOf, channelRows, type CostFn, type RateFn } from '../metrics/channel';
import { byOwner, hrMetrics, type HrOptions } from '../metrics/hr';
import { alerts } from '../sync/alerts';
import type { Snapshot } from '../sync/events';
import { SOURCES } from '../sync/sources';
import type { CleanRow } from '../sync/validate';
import { START_MONTH } from './ads';

/** 粗利率（率方式）の暫定値（DESIGN.md 論点7）。設定で上書きする */
export const DEFAULT_MARGIN_RATES: Record<string, number> = { 'ビズリーチ': 0.6, 'オープンワーク': 0.7, 'リファラル': 1 };

export function coverView(s: Snapshot, m: string, opt: HrOptions, costFn: CostFn, rateFn: RateFn) {
  const owners = SOURCES.map(x => x.ca);
  return {
    total: hrMetrics(s.candidates, s.selections, m, opt),
    byCa: byOwner(s.candidates, s.selections, m, opt, owners),
    channels: channelRows(s.candidates, s.selections, m, START_MONTH, opt, costFn, rateFn),
    /** 流入元が空の候補者（DESIGN.md 論点1：隠さず件数を出す） */
    unsetChannel: s.candidates.filter(c => channelOf(c['流入元']) === '未設定').length,
    candidates: s.candidates.length,
  };
}

const OPEN = (sel: CleanRow) => !['入社', '辞退', '不採用'].includes(sel['ステージ']);

export function caView(s: Snapshot, ca: string, m: string, opt: HrOptions, today: string) {
  const cands = s.candidates.filter(c => c._ca === ca);
  const ids = new Set(cands.map(c => c['候補者ID']));
  const sels = s.selections.filter(x => ids.has(x['候補者ID']));
  const openBy: Record<string, number> = {};
  for (const x of sels) if (OPEN(x)) openBy[x['候補者ID']] = (openBy[x['候補者ID']] ?? 0) + 1;
  const order = (c: CleanRow) => (c['活動状況'] === '活動中' ? '0' : '1') + (c['次回接点日'] || '9999');
  return {
    metrics: hrMetrics(cands, sels, m, opt),
    alerts: alerts(cands, sels, today),
    candidates: [...cands].sort((a, b) => order(a).localeCompare(order(b))).map(c => ({
      id: c['候補者ID'], channel: channelOf(c['流入元']), firstMeeting: c['初回面談日'] ?? '',
      activity: c['活動状況'] ?? '', nextContact: c['次回接点日'] ?? '',
      scheduled: c['面談日程確定日'] ?? '', result: c['面談結果'] ?? '', open: openBy[c['候補者ID']] ?? 0,
    })),
    selections: sels.filter(OPEN).sort((a, b) => (a['次の一手の期限'] || '9999').localeCompare(b['次の一手の期限'] || '9999')).map(x => ({
      id: x['候補者ID'], client: x['企業名'] ?? '', job: x['求人名'] ?? '', stage: x['ステージ'] ?? '',
      nextInterview: x['次回面接日'] ?? '', due: x['次の一手の期限'] ?? '',
    })),
  };
}
