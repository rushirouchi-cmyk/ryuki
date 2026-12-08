/** 職種コードタブ用の表データ（並べ替え・絞り込みだけ。定義は src/metrics/jobcode.ts） */
import type { Row } from '../ingest/util';
import { agreement, codeCoverage, focusJobOf, FOCUS_JOBS, UNCONFIRMED, UNKNOWN_CODE, type CodeTable } from '../metrics/jobcode';

/** CA別と全体の、入力状況と仮コードの一致 */
export function agreementRows(cands: Row[], table: CodeTable, cas: string[]) {
  const one = (label: string, cs: Row[]) => ({ label, cov: codeCoverage(cs), ag: agreement(cs, table) });
  return [...cas.map(ca => one(ca, cands.filter(c => c._ca === ca))), one('全体', cands)];
}

/** 重点職種別の人数（確定コード（主）で数える。9区分の順、そのあと表にないコード・未確定） */
export function focusCounts(cands: Row[], table: CodeTable): { focus: string; n: number }[] {
  const m = new Map<string, number>();
  for (const c of cands) { const f = focusJobOf(c, table); m.set(f, (m.get(f) ?? 0) + 1); }
  return [...FOCUS_JOBS, UNKNOWN_CODE, UNCONFIRMED].map(focus => ({ focus, n: m.get(focus) ?? 0 })).filter(r => r.n > 0 || (FOCUS_JOBS as readonly string[]).includes(r.focus));
}

/**
 * AI推定の一致率を、同じ候補者での仮コードの一致率と並べる（比べる相手をそろえるため、AI推定がある人に絞る）。
 * high：確からしさが閾値以上の推定だけ。
 */
export function aiComparison(cands: Row[], table: CodeTable, est: { id: string; code: string; confidence: number }[], high = 0.8) {
  const pred = new Map(est.map(e => [e.id, e.code]));
  const predHigh = new Map(est.filter(e => e.confidence >= high).map(e => [e.id, e.code]));
  const subset = cands.filter(c => pred.has(String(c['候補者ID'] ?? '').trim()));
  return {
    ai: agreement(subset, table, pred),
    aiHigh: agreement(subset, table, predHigh),
    provisional: agreement(subset, table),
    high,
  };
}
