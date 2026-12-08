/** シート同期：全CAのファイルを読み、検証し、前回との差分をイベントにする */
import { EventLog, toEvents, type Snapshot, type StageEvent } from './events';
import { readSource } from './read';
import { pickCodeTable } from './codes';
import { CODE_TABLE_RANGE, SOURCES, type SheetReader, type SheetSource } from './sources';
import { parseCodeTable, unknownCodes, type CodeTable, type CodeTableProblem } from '../metrics/jobcode';
import { validate, type Issue } from './validate';

export interface SourceStatus { ca: string; ok: boolean; candidates: number; selections: number; error?: string }
export interface CodeTableStatus { ca: string; version?: string; codes: number; problems: CodeTableProblem[] }
export interface SyncResult {
  snapshot: Snapshot; issues: Issue[]; status: SourceStatus[]; added: StageEvent[]; at: string;
  /** 職種コード表（M7）。各CAのファイルの表のうち、いちばん多くのファイルと同じ版。読めなければ undefined */
  codeTable?: CodeTable;
  codeTables: CodeTableStatus[];
}

/**
 * 1つのファイルが読めなくても他は進める。読めなかったCAは前回のスナップショットの行を残す
 * （一時的な失敗で数字が消えないように）。
 */
export async function syncAll(read: SheetReader, prev: Snapshot, log: EventLog, at: string,
  sources: SheetSource[] = SOURCES): Promise<SyncResult> {
  const snapshot: Snapshot = { candidates: [], selections: [] };
  const issues: Issue[] = [];
  const status: SourceStatus[] = [];
  const tables: { ca: string; table: CodeTable }[] = [];
  const codeTables: CodeTableStatus[] = [];
  for (const src of sources) {
    try {
      const v = validate(await readSource(src, read));
      snapshot.candidates.push(...v.candidates);
      snapshot.selections.push(...v.selections);
      issues.push(...v.issues);
      status.push({ ca: src.ca, ok: true, candidates: v.candidates.length, selections: v.selections.length });
      // コード表は読めなくても候補者・選考の同期は続ける
      try {
        const { table, problems } = parseCodeTable(await read(src.spreadsheetId, CODE_TABLE_RANGE));
        if (table.entries.length) tables.push({ ca: src.ca, table });
        codeTables.push({ ca: src.ca, version: table.entries.length ? table.version : undefined, codes: table.entries.length, problems });
      } catch {
        codeTables.push({ ca: src.ca, codes: 0, problems: [] });
      }
    } catch (e) {
      snapshot.candidates.push(...prev.candidates.filter(c => c._ca === src.ca));
      snapshot.selections.push(...prev.selections.filter(s => s._ca === src.ca));
      status.push({ ca: src.ca, ok: false, candidates: 0, selections: 0, error: e instanceof Error ? e.message : '読み込みに失敗しました' });
    }
  }
  // 他のファイルと候補者IDが重なっていないか
  const owner = new Map<string, string>();
  for (const c of snapshot.candidates) {
    const o = owner.get(c['候補者ID']);
    if (o && o !== c._ca) issues.push({ ca: c._ca, sheet: '候補者', row: 0, id: c['候補者ID'], column: '候補者ID', message: `候補者IDが${o}さんのファイルと重なっています`, level: 'warn' });
    owner.set(c['候補者ID'], c._ca);
  }
  const codeTable = pickCodeTable(tables);
  if (codeTable) {
    for (const t of tables) if (t.table.version !== codeTable.version)
      issues.push({ ca: t.ca, sheet: '候補者', row: 0, id: '', column: '職種コード', message: `職種コードタブの内容がほかのファイルと違います（${t.table.version}／使うのは ${codeTable.version}）`, level: 'warn' });
    for (const u of unknownCodes(snapshot.candidates, codeTable))
      issues.push({ ca: u.ca, sheet: '候補者', row: 0, id: u.id, column: u.column, message: 'コード表にないコードです', level: 'warn' });
  }
  const added = log.append(toEvents(prev, snapshot, at));
  return { snapshot, issues, status, added, at, codeTable, codeTables };
}

export { EventLog };
export type { Snapshot, StageEvent, Issue };
