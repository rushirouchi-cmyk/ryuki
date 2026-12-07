/** 画面の共通部品と数値の表示 */
import type { ReactNode } from 'react';

export const NA = <span className="na">—</span>;
export const f0 = (n: number | null | undefined) => (n == null ? NA : Math.round(n).toLocaleString('ja-JP'));
export const f1 = (n: number | null | undefined) => (n == null ? NA : n.toLocaleString('ja-JP', { maximumFractionDigits: 1 }));
export const yen = (n: number | null | undefined) => (n == null ? NA : '¥' + Math.round(n).toLocaleString('ja-JP'));
export const pc = (n: number | null | undefined) => (n == null ? NA : (n * 100).toFixed(1) + '%');
export const monthLabel = (m: string) => m.replace('-', '年') + '月';
/** 日本時間の今日 'YYYY-MM-DD' */
export const todayJst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

export function Table({ head, rows, foot, className }: { head: ReactNode[]; rows: ReactNode[][]; foot?: ReactNode[]; className?: string }) {
  return (
    <div className="wrap">
      <table className={className}>
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}
          {foot && <tr className="tot">{foot.map((c, j) => <td key={j}>{c}</td>)}</tr>}
        </tbody>
      </table>
    </div>
  );
}

export function Card({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return <div className="card"><div className="l">{label}</div><div className="v">{value}</div><div className="s">{sub ?? ' '}</div></div>;
}

export function Tag({ level, children }: { level: 'ok' | 'wn' | 'er' | ''; children: ReactNode }) {
  return <span className={'tag ' + level}>{children}</span>;
}
