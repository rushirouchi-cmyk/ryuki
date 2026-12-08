/**
 * 職種コードのAI推定（M7 試験運用、精度測定のみ。DECISIONS.md D-49・D-50）。
 * Claude に渡すのは求人側の情報だけ：応募求人コード・返信求人（候補者タブ）、選考の求人名。
 * 候補者ID・氏名・経歴・企業名・年収・メモは渡さない。候補者は送るたびに振る通し番号（k1, k2…）で指し、ページの中で候補者IDに戻す。
 * 推定はシートに書かず、確定コードとの一致率を測るだけ（`agreement` に渡す）。
 */
import type { Row } from '../ingest/util';
import type { CodeTable } from '../metrics/jobcode';

/** 渡す項目（これ以外は送らない） */
export const AI_INPUT_FIELDS = ['応募求人コード', '返信求人', '求人名（選考）'] as const;

export interface AiItem { k: string; id: string; applied: string; replied: string; jobs: string[] }
export interface AiEstimate { id: string; code: string; confidence: number }

const v = (r: Row, k: string) => String(r[k] ?? '').trim().slice(0, 200);

/** 推定に使える候補者（3項目のどれかがある人）。k は通し番号 */
export function aiItems(cands: Row[], sel: Row[]): AiItem[] {
  const jobs = new Map<string, Set<string>>();
  for (const s of sel) {
    const j = v(s, '求人名');
    if (!j) continue;
    const id = v(s, '候補者ID');
    if (!jobs.has(id)) jobs.set(id, new Set());
    jobs.get(id)!.add(j);
  }
  const out: AiItem[] = [];
  for (const c of cands) {
    const id = v(c, '候補者ID');
    const it = { id, applied: v(c, '応募求人コード'), replied: v(c, '返信求人'), jobs: [...(jobs.get(id) ?? [])].slice(0, 10) };
    if (it.applied || it.replied || it.jobs.length) out.push({ k: `k${out.length + 1}`, ...it });
  }
  return out;
}

/** Claude に送る文（コード表と、求人側の3項目だけ） */
export function aiPrompt(table: CodeTable, items: AiItem[]): string {
  const codes = table.entries.map(e => `- ${e.code}（重点職種：${e.focus}${e.note ? `／${e.note}` : ''}）`).join('\n');
  const data = items.map(i => JSON.stringify({ k: i.k, 応募求人コード: i.applied, 返信求人: i.replied, 求人名: i.jobs }));
  return [
    'あなたは人材紹介会社の職種分類の担当です。候補者ごとに、応募・返信・選考に使った「求人」の情報だけから、その候補者の職種コードを1つ推定してください。',
    '職種コードは必ず次の一覧の文字列そのままから選びます。判断できないときは code を空文字にします。',
    '',
    '# 職種コード一覧',
    codes,
    '',
    '# 候補者（1行1人。k は通し番号）',
    ...data,
    '',
    '# 出力',
    '次の形の JSON 配列だけを返してください。入力の全員分を、同じ k で返します。confidence は 0〜1 の確からしさです。',
    '[{"k":"k1","code":"建築＞施工管理（建築）","confidence":0.8}]',
  ].join('\n');
}

/** 返ってきた JSON を検証して候補者IDに戻す。一覧にないコード・知らない k は捨てて数える */
export function parseAiReply(reply: unknown, items: AiItem[], table: CodeTable): { estimates: AiEstimate[]; invalid: number; blank: number } {
  const byK = new Map(items.map(i => [i.k, i.id]));
  const known = new Set(table.entries.map(e => e.code));
  const estimates: AiEstimate[] = [];
  const done = new Set<string>();
  let invalid = 0, blank = 0;
  for (const r of Array.isArray(reply) ? reply : []) {
    const o = (r ?? {}) as Record<string, unknown>;
    const id = byK.get(String(o.k ?? ''));
    const code = String(o.code ?? '').trim();
    if (!id || done.has(id)) { invalid++; continue; }
    if (!code) { blank++; done.add(id); continue; }
    if (!known.has(code)) { invalid++; continue; }
    const conf = Number(o.confidence);
    estimates.push({ id, code, confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0 });
    done.add(id);
  }
  return { estimates, invalid, blank };
}

/** 一度に送る人数 */
export const AI_BATCH = 40;
export function batches<T>(xs: T[], n = AI_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}
