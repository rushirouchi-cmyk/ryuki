/**
 * 外部提出のスナップショット（docs/DESIGN.md 論点2・論点9、docs/DATA_MODEL.md report_snapshots）。
 * 作った時点の数字（伏せた後の値）と定義の版・設定を固定して保存する。追記専用で、あとから書き換えない。
 * 出力（xlsx・PDF）は必ずスナップショットから作り、出力の記録（export_log）も追記する。
 * M0 まではこのブラウザ（localStorage）に保存する。保存先は ReportStore で差し替える。
 */
import {
  COL_LABEL, COLUMNS, DEFINITION_VERSION, DEFINITIONS, DIMENSION_LABEL, maskRows, periodLabel, reportRows,
  type ColKey, type Dimension, type MaskedRow, type Period,
} from '../metrics/report';
import type { HrOptions } from '../metrics/hr';
import type { CodeTable } from '../metrics/jobcode';
import type { Row } from '../ingest/util';

export interface ReportSnapshot {
  id: string;
  createdAt: string; createdBy: string;
  period: Period; periodLabel: string;
  dimension: Dimension; dimensionLabel: string;
  showCompany: boolean;
  definitionVersion: string; definitions: string[];
  /** 職種別で使った職種コード表の版（コード表がなかったときは「シートの重点職種列」）。v1 のスナップショットにはない */
  codeTableVersion?: string;
  settings: { stdRate: number; offerDenom: string };
  columns: { key: ColKey; label: string }[];
  rows: MaskedRow[]; total: MaskedRow;
  /** 集計に使った候補者・選考の件数（データの範囲の確認用） */
  source: { candidates: number; selections: number };
  /** 再計算で作り直したときの元のスナップショット */
  supersedes?: string;
}

export interface ExportRecord { at: string; by: string; snapshotId: string; format: 'xlsx' | 'pdf'; filename: string; result: string }

export interface BuildInput {
  cands: Row[]; sel: Row[]; period: Period; dimension: Dimension; showCompany: boolean;
  opt: Required<HrOptions>; by: string; at: string; seq: number; supersedes?: string; codeTable?: CodeTable;
}

/** スナップショットの中身を作る（保存はしない） */
export function buildSnapshot(i: BuildInput): ReportSnapshot {
  const cols = COLUMNS[i.dimension];
  const { rows, total } = maskRows(reportRows(i.cands, i.sel, i.period, i.dimension, i.opt, { showCompany: i.showCompany, codeTable: i.codeTable }), cols);
  return {
    id: `R-${i.at.slice(0, 10).replace(/-/g, '')}-${String(i.seq).padStart(3, '0')}`,
    createdAt: i.at, createdBy: i.by,
    period: i.period, periodLabel: periodLabel(i.period),
    dimension: i.dimension, dimensionLabel: DIMENSION_LABEL[i.dimension],
    showCompany: i.dimension === 'placement' && i.showCompany,
    definitionVersion: DEFINITION_VERSION, definitions: [...DEFINITIONS],
    ...(i.dimension === 'job' ? { codeTableVersion: i.codeTable?.version ?? 'シートの重点職種（確定）列' } : {}),
    settings: { stdRate: i.opt.stdRate, offerDenom: i.opt.offerDenom },
    columns: cols.map(key => ({ key, label: COL_LABEL[key] })),
    rows, total,
    source: { candidates: i.cands.length, selections: i.sel.length },
    ...(i.supersedes ? { supersedes: i.supersedes } : {}),
  };
}

/** 同じ条件で今のデータ・定義から作り直したときに、表示する値が違うセルの数 */
export function diffCells(a: ReportSnapshot, b: ReportSnapshot): number {
  const cell = (s: ReportSnapshot) => {
    const m = new Map<string, unknown>();
    for (const r of [...s.rows, s.total]) for (const c of s.columns) m.set(r.key + '\t' + c.key, r.cells[c.key]);
    return m;
  };
  const x = cell(a), y = cell(b);
  let n = 0;
  for (const k of new Set([...x.keys(), ...y.keys()])) if (x.get(k) !== y.get(k)) n++;
  return n + (a.definitionVersion !== b.definitionVersion ? 1 : 0) + ((a.codeTableVersion ?? '') !== (b.codeTableVersion ?? '') ? 1 : 0);
}

/** 表の文字列（xlsx・PDF・画面で共通） */
export function tableOf(s: ReportSnapshot): { head: string[]; rows: string[][]; total: string[] } {
  const fmt = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('ja-JP') : String(v ?? ''));
  const line = (r: MaskedRow) => [r.key, ...s.columns.map(c => fmt(r.cells[c.key]))];
  return { head: [s.dimensionLabel.replace(/別$/, ''), ...s.columns.map(c => c.label)], rows: s.rows.map(line), total: line(s.total) };
}

/** 出力に埋め込む版と定義の行 */
export function metaLines(s: ReportSnapshot): [string, string][] {
  return [
    ['スナップショットID', s.id + (s.supersedes ? `（${s.supersedes} の再計算版）` : '')],
    ['作成日時', s.createdAt.replace('T', ' ').slice(0, 16)],
    ['作成者', s.createdBy],
    ['期間', s.periodLabel],
    ['切り口', s.dimensionLabel + (s.dimension === 'placement' ? (s.showCompany ? '（企業名あり）' : '（求人名のみ）') : '')],
    ['定義の版', s.definitionVersion],
    ...(s.codeTableVersion ? [['職種コード表の版', s.codeTableVersion] as [string, string]] : []),
    ['標準手数料率', Math.round(s.settings.stdRate * 1000) / 10 + '%'],
    ['対象データ', `候補者 ${s.source.candidates}人・選考 ${s.source.selections}件`],
  ];
}

export const fileBase = (s: ReportSnapshot) => `採用実績_${s.periodLabel}_${s.dimensionLabel}_${s.id}`;

/** 保存先。追記しかできない */
export interface ReportStore {
  snapshots(): ReportSnapshot[]; addSnapshot(s: ReportSnapshot): ReportSnapshot[];
  exports(): ExportRecord[]; addExport(e: ExportRecord): ExportRecord[];
}

function localList<T>(key: string) {
  let memo: T[] | null = null;
  const load = (): T[] => {
    if (memo) return memo;
    try { const a = JSON.parse(localStorage.getItem(key) ?? '[]'); memo = Array.isArray(a) ? a : []; } catch { memo = []; }
    return memo!;
  };
  const add = (x: T): T[] => {
    memo = [...load(), x];
    try { localStorage.setItem(key, JSON.stringify(memo)); } catch { /* 保存できない環境ではこの画面の間だけ */ }
    return memo;
  };
  return { load, add };
}

const snaps = localList<ReportSnapshot>('saiyo-kpi-report-snapshots-v1');
const exps = localList<ExportRecord>('saiyo-kpi-export-log-v1');
export const localReportStore: ReportStore = {
  snapshots: snaps.load, addSnapshot: snaps.add, exports: exps.load, addExport: exps.add,
};
