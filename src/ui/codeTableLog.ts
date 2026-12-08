/**
 * 職種コード表の版の履歴（M7）。同期で初めて見た版を、見た日時と中身ごと追記する（書き換えない）。
 * M0 まではこのブラウザ（localStorage）に保存する。M0 で job_codes（版付き）に移す。
 */
import type { CodeTable } from '../metrics/jobcode';

export interface CodeTableVersion extends CodeTable { seenAt: string }
export interface CodeTableLog { load(): CodeTableVersion[]; record(t: CodeTable, at: string): CodeTableVersion[] }

const KEY = 'saiyo-kpi-codetable-log-v1';

export function recordVersion(log: CodeTableVersion[], t: CodeTable, at: string): CodeTableVersion[] {
  if (log.some(v => v.version === t.version)) return log;
  return [...log, { ...t, seenAt: at }];
}

export const localCodeTableLog: CodeTableLog = {
  load() {
    try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
  },
  record(t, at) {
    const before = this.load();
    const after = recordVersion(before, t, at);
    if (after !== before) { try { localStorage.setItem(KEY, JSON.stringify(after)); } catch { /* 保存できなくても表示は続ける */ } }
    return after;
  },
};
