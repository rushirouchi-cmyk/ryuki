/** CA別ファイルごとの職種コード表から、使う1つを選ぶ（いちばん多くのファイルと同じ版。同数なら先のファイル） */
import type { CodeTable } from '../metrics/jobcode';

export function pickCodeTable(tables: { ca: string; table: CodeTable }[]): CodeTable | undefined {
  const count = new Map<string, number>();
  for (const t of tables) count.set(t.table.version, (count.get(t.table.version) ?? 0) + 1);
  let best: CodeTable | undefined;
  for (const t of tables) if (!best || (count.get(t.table.version) ?? 0) > (count.get(best.version) ?? 0)) best = t.table;
  return best;
}
