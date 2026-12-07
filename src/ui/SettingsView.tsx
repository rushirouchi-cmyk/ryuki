import type { Settings } from './settings';
import { DEFAULT_SETTINGS } from './settings';

const pct = (v: number) => Math.round(v * 1000) / 10;

export default function SettingsView({ s, set }: { s: Settings; set: (s: Settings) => void }) {
  const rate = (k: string, v: string) => set({ ...s, marginRates: { ...s.marginRates, [k]: Number(v) / 100 } });
  return (
    <>
      <h2>計算の設定</h2>
      <div className="form">
        <label>標準手数料率（%）<input type="number" min={0} max={100} step={0.5} value={pct(s.stdRate)} onChange={e => set({ ...s, stdRate: Number(e.target.value) / 100 })} /></label>
        <label>内定率の分母
          <select value={s.offerDenom} onChange={e => set({ ...s, offerDenom: e.target.value as Settings['offerDenom'] })}>
            <option value="interview">初回面接の件数</option>
            <option value="rec">推薦件数</option>
          </select>
        </label>
      </div>
      <h2>粗利率（率方式・暫定）</h2>
      <div className="form">
        {Object.keys(DEFAULT_SETTINGS.marginRates).map(k => (
          <label key={k}>{k}（%）<input type="number" min={0} max={100} step={1} value={pct(s.marginRates[k] ?? 0)} onChange={e => rate(k, e.target.value)} /></label>
        ))}
      </div>
      <p className="note">コスト＝売上×(1−粗利率)。Indeed・Airワークは取り込んだ広告費を使います。この画面の設定はこのブラウザにだけ保存されます（本番ではDBに変更履歴つきで保存します）。月ごとの上書き率はM4で付けます。</p>
      <button className="btn g" onClick={() => set(DEFAULT_SETTINGS)}>既定値に戻す</button>
    </>
  );
}
