/** CA別ファイルを読み、許可リストの列だけの行にする */
import { CANDIDATE_COLUMNS, SELECTION_COLUMNS, table } from '../ingest/sheet';
import type { Row } from '../ingest/util';
import { CANDIDATE_RANGES, SELECTION_RANGES, type SheetReader, type SheetSource } from './sources';

/** 列ごとに読んだ範囲を、行番号をそろえて横につなぐ */
export function joinColumns(parts: string[][][]): string[][] {
  const width = parts.map(p => Math.max(0, ...p.map(r => r.length), (p[0] ?? []).length));
  const rows = Math.max(0, ...parts.map(p => p.length));
  const out: string[][] = [];
  for (let i = 0; i < rows; i++) {
    const r: string[] = [];
    parts.forEach((p, k) => { for (let j = 0; j < width[k]; j++) r.push(p[i]?.[j] ?? ''); });
    out.push(r);
  }
  return out;
}

export interface RawSheet {
  source: SheetSource;
  /** 行。'_row' にシート上の行番号（2〜）が入る */
  candidates: Row[];
  selections: Row[];
}

function withRowNumbers(values: string[][], allow: readonly string[]) {
  // table() は空行を落とすので、行番号を先に列として付けておく
  const head = [...(values[0] ?? []), '_row'];
  const body = values.slice(1).map((r, i) => [...r, ...Array(Math.max(0, head.length - 1 - r.length)).fill(''), String(i + 2)]);
  return table([head, ...body], [...allow, '_row'])
    .filter(o => Object.entries(o).some(([k, v]) => k !== '_row' && v.trim() !== ''));
}

export async function readSource(source: SheetSource, read: SheetReader): Promise<RawSheet> {
  const get = (ranges: string[]) => Promise.all(ranges.map(r => read(source.spreadsheetId, r)));
  const [c, s] = await Promise.all([get(CANDIDATE_RANGES), get(SELECTION_RANGES)]);
  return {
    source,
    candidates: withRowNumbers(joinColumns(c), CANDIDATE_COLUMNS),
    selections: withRowNumbers(joinColumns(s), SELECTION_COLUMNS),
  };
}
