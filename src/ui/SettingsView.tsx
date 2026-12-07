/** 設定画面：標準手数料率・内定率の分母・粗利率（標準と月別）・実費入力・変更履歴。表示と入力だけ（計算は src/metrics/margin.ts） */
import { useEffect, useMemo, useState } from 'react';
import { costBasis, RATE_CHANNELS } from '../metrics/margin';
import { DEFAULT_MARGIN_RATES } from '../views/hr';
import { monthLabel } from './parts';
import {
  ANON, DEFAULTS, diffDraft, draftErrors, draftOf, ITEM_LABEL, nowJst,
  type ChangeEntry, type Draft, type Settings,
} from './settings';

const pctOf = (v: number | string | null) => (typeof v === 'number' ? Math.round(v * 1e5) / 1e3 + '%' : null);

/** 履歴の値の表示 */
function show(e: ChangeEntry, v: number | string | null): string {
  if (v == null) {
    if (e.item === 'marginRate') return e.month ? '（標準を使う）' : '（率を使わない）';
    return '（未入力）';
  }
  if (e.item === 'offerDenom') return v === 'rec' ? '推薦件数' : '初回面接の件数';
  if (e.item === 'costInput') return '¥' + Number(v).toLocaleString('ja-JP');
  return pctOf(v) ?? String(v);
}

export default function SettingsView({ s, months, append }: { s: Settings; months: string[]; append: (es: ChangeEntry[]) => void }) {
  const base = useMemo(() => draftOf(s, RATE_CHANNELS, months), [s, months]);
  const [draft, setDraft] = useState<Draft>(base);
  useEffect(() => setDraft(base), [base]);
  const errs = draftErrors(draft);
  const changes = diffDraft(s, draft, ANON, '');
  const ok = Object.keys(errs).length === 0;

  const inp = (k: string, w = 90, ph = '') => (
    <input
      type="text" inputMode="decimal" style={{ width: w }} value={draft[k] ?? ''} placeholder={ph}
      aria-invalid={!!errs[k]} title={errs[k]} className={errs[k] ? 'bad' : draft[k] !== base[k] ? 'chg' : ''}
      onChange={e => setDraft({ ...draft, [k]: e.target.value })}
    />
  );
  const save = () => { if (ok) append(diffDraft(s, draft, ANON, nowJst())); };
  const resetStd = () => {
    const d: Draft = { ...draft, stdRate: String(DEFAULTS.stdRate * 100), offerDenom: DEFAULTS.offerDenom };
    for (const ch of RATE_CHANNELS) d[`rate\t${ch}\t`] = String(DEFAULT_MARGIN_RATES[ch] * 100);
    setDraft(d);
  };
  const stdPh = (ch: string) => (draft[`rate\t${ch}\t`] ? `標準 ${draft[`rate\t${ch}\t`]}` : '');

  return (
    <>
      <h2>計算の設定</h2>
      <div className="form">
        <label>標準手数料率（%）{inp('stdRate', 140)}</label>
        <label>内定率の分母
          <select value={draft.offerDenom} onChange={e => setDraft({ ...draft, offerDenom: e.target.value })}>
            <option value="interview">初回面接の件数</option>
            <option value="rec">推薦件数</option>
          </select>
        </label>
      </div>

      <h2>粗利率（標準）</h2>
      <div className="form">
        {RATE_CHANNELS.map(ch => <label key={ch}>{ch}（%）{inp(`rate\t${ch}\t`, 140, '空欄＝実費')}</label>)}
      </div>
      <p className="note">
        コスト＝売上×(1−粗利率)。標準を空欄にすると、その媒体は率を使わず下の「実費」を使います。
        Indeed・Airワークは率を使わず、取り込んだ広告費をコストにします。
      </p>

      <h2>粗利率の月別上書き（%）</h2>
      <div className="wrap">
        <table className="grid">
          <thead><tr><th>流入元</th>{months.map(m => <th key={m}>{monthLabel(m)}</th>)}</tr></thead>
          <tbody>
            {RATE_CHANNELS.map(ch => (
              <tr key={ch}><td>{ch}</td>{months.map(m => <td key={m}>{inp(`rate\t${ch}\t${m}`, 80, stdPh(ch))}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">空欄の月は標準の率を使います。月の率を入れると、その月だけ標準より優先します。</p>

      <h2>実費（円）</h2>
      <div className="wrap">
        <table className="grid">
          <thead><tr><th>流入元</th>{months.map(m => <th key={m}>{monthLabel(m)}</th>)}</tr></thead>
          <tbody>
            {RATE_CHANNELS.map(ch => (
              <tr key={ch}>
                <td>{ch}</td>
                {months.map(m => (
                  <td key={m}>
                    {inp(`cost\t${ch}\t${m}`, 110)}
                    <div className="mut sm">{costBasis(ch, m, s.rates, s.costs, DEFAULT_MARGIN_RATES)}</div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">
        実費は、その月に率（月別・標準）がないときだけ使います（率があれば率が優先）。セルの下の小さな字は、保存済みの設定で今どちらを使っているかです。
        人件費・返戻金は未対応です（決まり次第追加します）。
      </p>

      <div className="form">
        <button className="btn" disabled={!ok || changes.length === 0} onClick={save}>保存（{changes.length}件の変更）</button>
        <button className="btn g" disabled={changes.length === 0} onClick={() => setDraft(base)}>入力を取り消す</button>
        <button className="btn g" onClick={resetStd}>標準の値を既定値に戻す（保存前）</button>
      </div>
      {!ok && <p className="note er">赤い枠の欄を直してください（{[...new Set(Object.values(errs))].join('／')}）。</p>}

      <h2>変更履歴</h2>
      {s.log.length === 0 ? <p className="note">まだ変更はありません（すべて既定値）。</p> : (
        <div className="wrap">
          <table className="l">
            <thead><tr><th>日時</th><th>変更者</th><th>項目</th><th>流入元</th><th>月</th><th>変更前</th><th>変更後</th></tr></thead>
            <tbody>
              {[...s.log].reverse().map((e, i) => (
                <tr key={i}>
                  <td>{e.changedAt.replace('T', ' ').slice(0, 16)}</td>
                  <td>{e.changedBy}</td>
                  <td>{ITEM_LABEL[e.item]}</td>
                  <td>{e.channel ?? ''}</td>
                  <td>{e.item === 'marginRate' ? (e.month ? monthLabel(e.month) : '標準') : e.month ? monthLabel(e.month) : ''}</td>
                  <td>{show(e, e.before)}</td>
                  <td>{show(e, e.after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="note">
        設定は変更履歴だけを追記して保存し、消したり書き換えたりしません。今はこのブラウザにだけ保存されます（M0 でDBに移し、変更者はログインした人になります）。
      </p>
    </>
  );
}
