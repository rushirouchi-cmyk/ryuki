/**
 * 入力漏れ・期限切れ（docs/DESIGN.md 論点10の通知の対象）。
 * 面談予定日を過ぎても面談結果が空、次回接点日が未設定・超過、次の一手の期限切れ。
 */
import type { CleanRow } from './validate';

export interface Alert { ca: string; id: string; kind: string; date: string }

export function alerts(cands: CleanRow[], sels: CleanRow[], today: string): Alert[] {
  const out: Alert[] = [];
  for (const c of cands) {
    const base = { ca: c._ca, id: c['候補者ID'] };
    if (c['面談予定日'] && c['面談予定日'] < today && !c['面談結果']) out.push({ ...base, kind: '面談予定日を過ぎたが面談結果が空', date: c['面談予定日'] });
    if (c['活動状況'] === '活動中') {
      if (!c['次回接点日']) out.push({ ...base, kind: '次回接点日が未設定', date: '' });
      else if (c['次回接点日'] < today) out.push({ ...base, kind: '次回接点日を過ぎている', date: c['次回接点日'] });
    }
  }
  const open = (s: CleanRow) => !['入社', '辞退', '不採用'].includes(s['ステージ']);
  for (const s of sels) {
    if (!open(s)) continue;
    const base = { ca: s._ca, id: s['候補者ID'] };
    if (!s['次の一手の期限']) out.push({ ...base, kind: `選考（${s['企業名']}）の次の一手の期限が未設定`, date: '' });
    else if (s['次の一手の期限'] < today) out.push({ ...base, kind: `選考（${s['企業名']}）の次の一手の期限切れ`, date: s['次の一手の期限'] });
  }
  return out.sort((a, b) => a.ca.localeCompare(b.ca) || a.date.localeCompare(b.date));
}
