/**
 * 取り込み後の整合チェック（docs/DESIGN.md 論点10）。旧版 checks() の移植。
 * 毎回実行して画面に出す。結果は隠さない。
 */
import { total } from '../metrics/ad';
import { matchApplicants } from './parsers';
import type { IngestStore } from './store';
import { month } from './util';

export type CheckLevel = 'ok' | 'warn' | 'error';
export interface Check { level: CheckLevel; title: string; detail: string }

const yen = (n: number) => n.toLocaleString('ja-JP');

export function runChecks(s: IngestStore, m: string): Check[] {
  const out: Check[] = [];
  const di = total([...s.indeedDaily.values()].filter(r => month(r.date) === m));
  const jobs = [...s.jobs.values()].filter(j => j.media === 'indeed' && month(j.from) === m && month(j.to) === m);

  if (di.imp || jobs.length) {
    if (!jobs.length) {
      out.push({ level: 'warn', title: 'Indeed求人別データ未取込', detail: '日次は取り込み済みですが、この月の求人別（JobsCampaigns）がありません。' });
    } else {
      const jt = total(jobs);
      const ok = jt.cost === di.cost && jt.app === di.app;
      out.push({
        level: ok ? 'ok' : 'error', title: 'Indeed 日次と求人別の合計',
        detail: `応募 日次${di.app}／求人別${jt.app}、費用 日次${yen(di.cost)}／求人別${yen(jt.cost)}` + (ok ? '（一致）' : '（不一致：取込漏れの可能性）'),
      });
    }
    const apps = [...s.indeedApplicants.values()].filter(a => month(a.date) === m);
    if (apps.length || di.app) {
      const ok = apps.length === di.app;
      out.push({
        level: ok ? 'ok' : 'warn', title: 'Indeed 応募者名簿と応募数',
        detail: `名簿${apps.length}名／応募数${di.app}件` + (ok ? '（一致）' : `（差${di.app - apps.length}：同一人物の重複応募・名簿の取り漏れを確認）`),
      });
      const allJobs = [...s.jobs.values()].filter(j => j.media === 'indeed');
      if (apps.length && allJobs.length) {
        const mt = matchApplicants(apps, allJobs);
        const r = mt.hit / mt.total;
        out.push({
          level: r >= 0.9 ? 'ok' : 'warn', title: '応募者→求人の自動紐付け',
          detail: `${mt.hit}/${mt.total}名（${(r * 100).toFixed(0)}%）。未紐付けは求人別データにない月の求人の可能性。`,
        });
      }
    }
  }
  if (!s.indeedDaily.size && !s.airAds.size) {
    out.push({ level: 'warn', title: 'データ未取込', detail: 'CSVを取り込んでください。' });
  }
  return out;
}
