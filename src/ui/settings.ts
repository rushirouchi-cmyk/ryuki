/** 設定（標準手数料率・内定率の分母・粗利率）。本番ではDBに版付きで保存する（DESIGN.md 論点7） */
import type { OfferDenom } from '../metrics/hr';
import { DEFAULT_MARGIN_RATES } from '../views/hr';

export interface Settings { stdRate: number; offerDenom: OfferDenom; marginRates: Record<string, number> }
export const DEFAULT_SETTINGS: Settings = { stdRate: 0.35, offerDenom: 'interview', marginRates: { ...DEFAULT_MARGIN_RATES } };

const KEY = 'saiyo-kpi-settings-v1';
export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s && typeof s.stdRate === 'number') return { ...DEFAULT_SETTINGS, ...s, marginRates: { ...DEFAULT_MARGIN_RATES, ...s.marginRates } };
  } catch { /* 保存できない環境では既定値 */ }
  return DEFAULT_SETTINGS;
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 無視 */ }
}
