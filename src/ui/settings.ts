/**
 * 設定（標準手数料率・内定率の分母・粗利率・実費入力）と変更履歴。
 * 設定は追記専用の変更履歴だけを保存し、今の値は履歴から組み立てる（docs/DATA_MODEL.md margin_rates・cost_inputs・settings_history）。
 * M0 まではこのブラウザ（localStorage）に保存する。保存先は SettingsStore を差し替えればDBにできる。
 */
import type { OfferDenom } from '../metrics/hr';
import type { CostInputEntry, MarginRateEntry } from '../metrics/margin';
import { DEFAULT_MARGIN_RATES } from '../views/hr';

export type SettingItem = 'stdRate' | 'offerDenom' | 'marginRate' | 'costInput';
export const ITEM_LABEL: Record<SettingItem, string> = { stdRate: '標準手数料率', offerDenom: '内定率の分母', marginRate: '粗利率', costInput: '実費' };

/** 変更履歴の1行（追記専用）。channel・month は粗利率・実費のときだけ。month=null は標準の率 */
export interface ChangeEntry {
  item: SettingItem; channel?: string; month?: string | null;
  before: number | string | null; after: number | string | null;
  changedBy: string; changedAt: string;
}

export interface Settings {
  stdRate: number; offerDenom: OfferDenom;
  rates: MarginRateEntry[]; costs: CostInputEntry[];
  log: ChangeEntry[];
}

export const DEFAULTS = { stdRate: 0.35, offerDenom: 'interview' as OfferDenom, marginRates: DEFAULT_MARGIN_RATES };
/** ログインまでの変更者の表示 */
export const ANON = 'このブラウザ（未ログイン）';

/** 変更履歴から今の設定を組み立てる */
export function fromLog(log: ChangeEntry[]): Settings {
  let stdRate = DEFAULTS.stdRate;
  let offerDenom = DEFAULTS.offerDenom;
  const rates: MarginRateEntry[] = [];
  const costs: CostInputEntry[] = [];
  for (const e of log) {
    if (e.item === 'stdRate' && typeof e.after === 'number') stdRate = e.after;
    else if (e.item === 'offerDenom' && (e.after === 'interview' || e.after === 'rec')) offerDenom = e.after;
    else if (e.item === 'marginRate' && e.channel)
      rates.push({ channel: e.channel, month: e.month ?? null, rate: typeof e.after === 'number' ? e.after : null, changedBy: e.changedBy, changedAt: e.changedAt });
    else if (e.item === 'costInput' && e.channel && e.month)
      costs.push({ channel: e.channel, month: e.month, amount: typeof e.after === 'number' ? e.after : null, changedBy: e.changedBy, changedAt: e.changedAt });
  }
  return { stdRate, offerDenom, rates, costs, log };
}

/** 保存先。追記しかできない */
export interface SettingsStore { load(): ChangeEntry[]; append(entries: ChangeEntry[]): ChangeEntry[] }

const KEY_V1 = 'saiyo-kpi-settings-v1';
const KEY = 'saiyo-kpi-settings-log-v2';

/** 旧形式（v1：今の値だけ）を履歴に移す。既定値と同じものは移さない */
export function migrateV1(v1: unknown, at: string): ChangeEntry[] {
  const s = v1 as { stdRate?: unknown; offerDenom?: unknown; marginRates?: Record<string, unknown> } | null;
  if (!s || typeof s.stdRate !== 'number') return [];
  const by = '移行（旧設定）';
  const o: ChangeEntry[] = [];
  if (s.stdRate !== DEFAULTS.stdRate) o.push({ item: 'stdRate', before: DEFAULTS.stdRate, after: s.stdRate, changedBy: by, changedAt: at });
  if (s.offerDenom === 'rec') o.push({ item: 'offerDenom', before: DEFAULTS.offerDenom, after: 'rec', changedBy: by, changedAt: at });
  for (const [ch, v] of Object.entries(s.marginRates ?? {})) {
    const d = DEFAULTS.marginRates[ch];
    if (typeof v === 'number' && d != null && v !== d) o.push({ item: 'marginRate', channel: ch, month: null, before: d, after: v, changedBy: by, changedAt: at });
  }
  return o;
}

let memo: ChangeEntry[] | null = null;
export const localStore: SettingsStore = {
  load() {
    if (memo) return memo;
    memo = readLocal();
    return memo;
  },
  append(entries) {
    memo = [...this.load(), ...entries];
    try { localStorage.setItem(KEY, JSON.stringify(memo)); } catch { /* 保存できない環境ではこの画面の間だけ */ }
    return memo;
  },
};

function readLocal(): ChangeEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
      if (raw) { const a = JSON.parse(raw); if (Array.isArray(a)) return a; }
      const old = localStorage.getItem(KEY_V1);
      if (old) {
        const m = migrateV1(JSON.parse(old), nowJst());
        localStorage.setItem(KEY, JSON.stringify(m));
        return m;
      }
  } catch { /* 読めない環境では既定値 */ }
  return [];
}

/** 日本時間の現在 'YYYY-MM-DDTHH:mm:ss+09:00' */
export const nowJst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19) + '+09:00';

/**
 * 画面の下書き（入力欄の文字列）。キーは 'stdRate' 'offerDenom' 'rate\t媒体\t月'（標準は月が空）'cost\t媒体\t月'。
 * 率は％、実費は円で書く。空欄＝標準の率なら「率を使わない」、月の率なら「上書きなし」、実費なら「未入力」。
 */
export type Draft = Record<string, string>;

const num = (v: string): number | null => {
  const t = v.normalize('NFKC').replace(/[,，¥円%％\s]/g, '');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const pctStr = (v: number | null | undefined) => (v == null ? '' : String(round(v * 100)));

function lastOf<T extends { channel: string; month: string | null }>(es: T[], ch: string, month: string | null) {
  for (let i = es.length - 1; i >= 0; i--) if (es[i].channel === ch && es[i].month === month) return es[i];
  return undefined;
}

/** 媒体・月の「入力された値」（解決前）。標準の率は一度も変えていなければ既定値 */
export function rawRate(s: Settings, ch: string, month: string | null): number | null {
  const e = lastOf(s.rates, ch, month);
  if (e) return e.rate;
  return month == null ? DEFAULTS.marginRates[ch] ?? null : null;
}
export function rawCost(s: Settings, ch: string, month: string): number | null {
  return lastOf(s.costs, ch, month)?.amount ?? null;
}

export function draftOf(s: Settings, channels: readonly string[], months: string[]): Draft {
  const d: Draft = { stdRate: pctStr(s.stdRate), offerDenom: s.offerDenom };
  for (const ch of channels) {
    d[`rate\t${ch}\t`] = pctStr(rawRate(s, ch, null));
    for (const m of months) {
      d[`rate\t${ch}\t${m}`] = pctStr(rawRate(s, ch, m));
      const c = rawCost(s, ch, m);
      d[`cost\t${ch}\t${m}`] = c == null ? '' : String(c);
    }
  }
  return d;
}

/** 入力の誤り（保存しない）。キー→メッセージ */
export function draftErrors(d: Draft): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of Object.entries(d)) {
    if (k === 'offerDenom') continue;
    const t = v.trim();
    if (t === '') { if (k === 'stdRate') o[k] = '空にはできません'; continue; }
    const n = num(t);
    if (n == null) o[k] = '数字で入力してください';
    else if (k.startsWith('cost') ? n < 0 : n < 0 || n > 100) o[k] = k.startsWith('cost') ? '0以上で入力してください' : '0〜100で入力してください';
  }
  return o;
}

/** 下書きと今の値の差を、追記する変更履歴にする */
export function diffDraft(s: Settings, d: Draft, by: string, at: string): ChangeEntry[] {
  const o: ChangeEntry[] = [];
  for (const [k, v] of Object.entries(d)) {
    if (k === 'stdRate') {
      const n = num(v);
      if (n != null && round(n / 100) !== round(s.stdRate)) o.push({ item: 'stdRate', before: s.stdRate, after: round(n / 100), changedBy: by, changedAt: at });
    } else if (k === 'offerDenom') {
      if (v !== s.offerDenom) o.push({ item: 'offerDenom', before: s.offerDenom, after: v, changedBy: by, changedAt: at });
    } else {
      const [kind, ch, m] = k.split('\t');
      const n = num(v);
      if (kind === 'rate') {
        const month = m || null;
        const before = rawRate(s, ch, month);
        const after = n == null ? null : round(n / 100);
        if (after !== (before == null ? null : round(before))) o.push({ item: 'marginRate', channel: ch, month, before, after, changedBy: by, changedAt: at });
      } else if (kind === 'cost') {
        const before = rawCost(s, ch, m);
        if (n !== before) o.push({ item: 'costInput', channel: ch, month: m, before, after: n, changedBy: by, changedAt: at });
      }
    }
  }
  return o;
}
