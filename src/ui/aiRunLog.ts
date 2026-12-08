/**
 * AI推定（試験運用）の実行記録。候補者ID・推定コード・確からしさだけを持つ（送った求人の情報は残さない）。
 * M0 まではこのブラウザ（localStorage）に追記する（直近20回）。M0 で job_code_assignments（kind=ai）に移す。
 */
import type { AiEstimate } from '../jobcode/ai';

export interface AiRun { at: string; codeTableVersion: string; sent: number; estimates: AiEstimate[]; invalid: number; blank: number; failedBatches: number }
const KEY = 'saiyo-kpi-ai-runs-v1';
const MAX = 20;

export const aiRunLog = {
  load(): AiRun[] {
    try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
  },
  append(r: AiRun): AiRun[] {
    const all = [...this.load(), r].slice(-MAX);
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* 保存できなくても表示は続ける */ }
    return all;
  },
};
