/**
 * 顧客管理（ステージ別タブ）の振り分け。並べ替え・絞り込みだけ（計算は src/metrics/、要対応は src/sync/alerts.ts）。
 * 候補者は「進行中の選考のうち一番進んだステージ」でタブに入れる。進行中がなければ活動状況で決める。
 */
import { channelOf } from '../metrics/channel';
import { alerts, type Alert } from '../sync/alerts';
import type { Snapshot } from '../sync/events';
import type { CleanRow } from '../sync/validate';

export const CRM_TABS = ['要対応', '面談前後', '提案・推薦', '面接', '内定・承諾', '入社・終了'] as const;
export type CrmTab = (typeof CRM_TABS)[number];

const RANK: Record<string, number> = { '提案': 1, '推薦・書類選考中': 2, '面接': 3, '内定': 4, '内定承諾': 5 };
const CLOSED = ['入社', '辞退', '不採用'];
const TAB_OF_RANK: Record<number, Exclude<CrmTab, '要対応'>> = { 1: '提案・推薦', 2: '提案・推薦', 3: '面接', 4: '内定・承諾', 5: '内定・承諾' };

export interface CrmCard {
  id: string; candidate: CleanRow; selections: CleanRow[];
  tab: Exclude<CrmTab, '要対応'>;
  /** 一番進んだ進行中のステージ（なければ空） */
  stage: string;
  channel: string;
  alerts: Alert[];
}

/** その候補者が入るステージのタブ（要対応は別に重ねて出す） */
export function tabOf(c: CleanRow, sels: CleanRow[]): Exclude<CrmTab, '要対応'> {
  const open = sels.filter(s => !CLOSED.includes(s['ステージ']));
  const top = Math.max(0, ...open.map(s => RANK[s['ステージ']] ?? 0));
  if (top) return TAB_OF_RANK[top];
  if (sels.some(s => s['ステージ'] === '入社') || ['決定', '終了'].includes(c['活動状況'])) return '入社・終了';
  return '面談前後';
}

export function crmCards(s: Snapshot, ca: string, today: string): CrmCard[] {
  const cands = s.candidates.filter(c => c._ca === ca);
  const ids = new Set(cands.map(c => c['候補者ID']));
  const sels = s.selections.filter(x => ids.has(x['候補者ID']));
  const al = alerts(cands, sels, today);
  return cands.map(c => {
    const id = c['候補者ID'];
    const ss = sels.filter(x => x['候補者ID'] === id)
      .sort((a, b) => (CLOSED.includes(a['ステージ']) ? 1 : 0) - (CLOSED.includes(b['ステージ']) ? 1 : 0) || (RANK[b['ステージ']] ?? 0) - (RANK[a['ステージ']] ?? 0));
    const open = ss.filter(x => !CLOSED.includes(x['ステージ']));
    return {
      id, candidate: c, selections: ss, tab: tabOf(c, ss),
      stage: open[0]?.['ステージ'] ?? '', channel: channelOf(c['流入元']),
      alerts: al.filter(a => a.id === id),
    };
  }).sort((a, b) => (a.candidate['次回接点日'] || '9999').localeCompare(b.candidate['次回接点日'] || '9999') || a.id.localeCompare(b.id, 'ja', { numeric: true }));
}

/** タブで絞る。要対応はアラートのある候補者 */
export function inTab(cards: CrmCard[], tab: CrmTab): CrmCard[] {
  return tab === '要対応' ? cards.filter(c => c.alerts.length) : cards.filter(c => c.tab === tab);
}
