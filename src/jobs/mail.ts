/**
 * 定期処理（M6）のメール文面を作る（docs/SPEC.md 10章）。送らずに Gmail の下書きにする前提。
 * 載せるのは候補者ID・項目・件数・企業名だけ。氏名・自由記入は読んでもいないので載らない（D-38）。
 */
import { total, rates } from '../metrics/ad';
import { hrMetrics, hrRangeCounts, type HrOptions } from '../metrics/hr';
import type { IngestStore } from '../ingest/store';
import { alerts, type Alert } from '../sync/alerts';
import type { Snapshot } from '../sync/events';
import type { SourceStatus } from '../sync/index';
import type { Issue } from '../sync/validate';
import { indeedLastDate, indeedRangeRows, mediaRows } from '../views/ads';
import { ADMIN_EMAIL, CA_EMAIL, DRIVE_FOLDER, PAGE_URL } from './config';

export interface Draft { to: string[]; subject: string; body: string }
export interface RejectedFile { name: string; reason: string }
export interface JobInput {
  snapshot: Snapshot; issues: Issue[]; status: SourceStatus[];
  store: IngestStore; rejected: RejectedFile[];
  today: string; opt: Required<HrOptions>;
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const n0 = (v: number) => Math.round(v).toLocaleString('ja-JP');
const yen = (v: number | null) => (v == null ? '—' : '¥' + n0(v));
const pc = (v: number | null) => (v == null ? '—' : (v * 100).toFixed(1) + '%');
function addDays(d: string, k: number): string {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + k);
  return t.toISOString().slice(0, 10);
}
/** 0=日曜 … 1=月曜 */
const dow = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay();
export const isMonday = (d: string) => dow(d) === 1;

const alertLine = (a: Alert) => `・候補者ID ${a.id}：${a.kind}${a.date ? `（${a.date}）` : ''}`;
const FOOT = `\n顧客管理タブで直せます：${PAGE_URL}\n（このメールは採用KPI管理の定期処理が下書きとして作りました。内容を確認してから送ってください。）`;

/** 同期・取り込みの問題（管理者向け） */
function problems(i: JobInput): string[] {
  const o: string[] = [];
  for (const s of i.status) if (!s.ok) o.push(`・${s.ca}さんのシートを読めませんでした`);
  const errs = i.issues.filter(x => x.level === 'error');
  const byCa = new Map<string, number>();
  for (const e of errs) byCa.set(e.ca, (byCa.get(e.ca) ?? 0) + 1);
  for (const [ca, k] of byCa) o.push(`・${ca}さんのシートで取り込まなかった行：${k}件（取り込み・同期タブに理由）`);
  for (const r of i.rejected) o.push(`・取り込めなかったCSV：${r.name}（${r.reason}）`);
  return o;
}

/** 平日の朝：各CA（本人の分）と管理者（全員分＋同期・取り込みの問題）。何もない人には作らない */
export function dailyDrafts(i: JobInput): Draft[] {
  const all = alerts(i.snapshot.candidates, i.snapshot.selections, i.today);
  const out: Draft[] = [];
  const cas = i.status.map(s => s.ca);
  for (const ca of cas) {
    const to = CA_EMAIL[ca];
    const mine = all.filter(a => a.ca === ca);
    if (!to || to === ADMIN_EMAIL || !mine.length) continue;
    out.push({
      to: [to],
      subject: `【採用KPI】入力漏れ・期限切れ ${mine.length}件（${ca}さん・${md(i.today)}）`,
      body: `${ca}さん\n\n${md(i.today)}時点で、転職者管理シートに次の入力漏れ・期限切れがあります。\n\n${mine.map(alertLine).join('\n')}\n${FOOT}`,
    });
  }
  const pr = problems(i);
  if (all.length || pr.length) {
    const sec = cas.map(ca => {
      const mine = all.filter(a => a.ca === ca);
      return `■ ${ca}さん（${mine.length}件）\n${mine.length ? mine.map(alertLine).join('\n') : '・なし'}`;
    }).join('\n\n');
    out.push({
      to: [ADMIN_EMAIL],
      subject: `【採用KPI】入力漏れ・期限切れ 全員分 ${all.length}件（${md(i.today)}）`,
      body: `${md(i.today)}時点の入力漏れ・期限切れです。\n\n${sec}\n${pr.length ? `\n■ 同期・取り込みの問題\n${pr.join('\n')}\n` : ''}${FOOT}`,
    });
  }
  return out;
}

/** 月曜の朝：先週（月〜日）と今月（1日〜昨日）のサマリーを管理者へ */
export function weeklyDraft(i: JobInput): Draft {
  const to = addDays(i.today, -1);
  const from = addDays(i.today, -7);
  const { candidates: C, selections: S } = i.snapshot;
  const w = hrRangeCounts(C, S, from, to, i.opt);
  const byCa = i.status.map(s => {
    const cs = C.filter(c => c._ca === s.ca);
    const ids = new Set(cs.map(c => c['候補者ID']));
    const x = hrRangeCounts(cs, S.filter(t => ids.has(t['候補者ID'])), from, to, i.opt);
    return `・${s.ca}：面談 ${x.meet}／推薦 ${x.recCount}／初回面接 ${x.itv}／内定 ${x.offers}／入社 ${x.joins}`;
  });
  const ind = total(indeedRangeRows(i.store, from, to));
  const indR = rates(ind);
  const last = indeedLastDate(i.store);
  const m = to.slice(0, 7);
  const h = hrMetrics(C, S, m, i.opt);
  const adM = total([...mediaRows(i.store, 'indeed', m), ...mediaRows(i.store, 'air', m)]);
  const al = alerts(C, S, i.today);
  const pr = problems(i);
  const lines = [
    `採用KPIの週次サマリーです（先週 ${md(from)}〜${md(to)}）。`,
    '',
    '■ 先週の人材紹介',
    `面談 ${w.meet}／推薦 ${w.recCount}／初回面接 ${w.itv}／内定 ${w.offers}／承諾 ${w.accepted}／入社 ${w.joins}／売上 ${n0(w.sales)}万円`,
    ...byCa,
    '',
    '■ 先週の求人広告（Indeed）',
    ind.imp || ind.cost
      ? `表示 ${n0(ind.imp)}／クリック ${n0(ind.clk)}／応募 ${n0(ind.app)}／費用 ${yen(ind.cost)}／CPA ${yen(indR.cpa)}`
      : `データなし（Drive の「${DRIVE_FOLDER.name}」に日次CSVがありません${last ? `。最終日 ${last}` : ''}）`,
    ...(last && last < to ? [`※ 日次CSVは ${last} までです。最新のCSVをフォルダに置いてください。`] : []),
    '',
    `■ 今月（${Number(m.slice(5))}月1日〜${md(to)}）`,
    `面談 ${h.meet}／着座率 ${h.hasMeetCols ? pc(h.meetRate) : '—'}／推薦率 ${pc(h.recRate)}／内定 ${h.offers}（内定率 ${pc(h.offerRate)}）／入社 ${h.joins}／売上 ${n0(h.sales)}万円`,
    `広告（Indeed＋Airワーク）：応募 ${n0(adM.app)}／費用 ${yen(adM.cost)}／CPA ${yen(rates(adM).cpa)}`,
    '',
    `■ 入力漏れ・期限切れ（${md(i.today)}時点）`,
    ...i.status.map(s => `・${s.ca}：${al.filter(a => a.ca === s.ca).length}件`),
    ...(pr.length ? ['', '■ 同期・取り込みの問題', ...pr] : []),
    '',
    `標準手数料率 ${Math.round(i.opt.stdRate * 1000) / 10}%・内定率の分母 ${i.opt.offerDenom === 'rec' ? '推薦件数' : '初回面接'}で計算しています（定期処理は既定の設定を使います）。`,
    `詳しくはページで：${PAGE_URL}`,
    '（このメールは採用KPI管理の定期処理が下書きとして作りました。内容を確認してから送ってください。）',
  ];
  return { to: [ADMIN_EMAIL], subject: `【採用KPI】週次サマリー ${md(from)}〜${md(to)}`, body: lines.join('\n') };
}
