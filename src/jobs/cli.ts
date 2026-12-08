/**
 * 定期処理（M6）のコマンド。Claude の定期タスクが実行する（docs/SPEC.md 10章、運用手順は docs/OPERATIONS.md）。
 *   npm run job -- plan <作業フォルダ>   … 読むシートの範囲と保存先を plan.json に書く
 *   npm run job -- run <作業フォルダ> [--today YYYY-MM-DD]
 *     … sheets/*.json（get_values の結果）と csv/*（Drive から落としたCSV・ZIP）を読み、drafts.json に下書きを書く
 * 標準出力には件数だけを出す（候補者の情報は出さない）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ingestFiles } from '../ingest/files';
import { IngestStore } from '../ingest/store';
import { EventLog, syncAll } from '../sync/index';
import { CANDIDATE_RANGES, CODE_TABLE_RANGE, SELECTION_RANGES, SOURCES } from '../sync/sources';
import { valuesOf } from '../sync/values';
import { DRIVE_FOLDER } from './config';
import { dailyDrafts, isMonday, weeklyDraft, type RejectedFile } from './mail';

interface PlanItem { file: string; ca: string; spreadsheetId: string; range: string }

export function plan(): { driveFolder: typeof DRIVE_FOLDER; sheets: PlanItem[]; csvDir: string } {
  const sheets: PlanItem[] = [];
  for (const s of SOURCES) for (const range of [...CANDIDATE_RANGES, ...SELECTION_RANGES, CODE_TABLE_RANGE])
    sheets.push({ file: `sheets/${String(sheets.length).padStart(2, '0')}.json`, ca: s.ca, spreadsheetId: s.spreadsheetId, range });
  return { driveFolder: DRIVE_FOLDER, sheets, csvDir: 'csv' };
}

const todayJst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

export async function run(dir: string, today = todayJst()) {
  const p = plan();
  const map = new Map<string, string[][]>();
  for (const it of p.sheets) {
    const f = path.join(dir, it.file);
    if (fs.existsSync(f)) map.set(`${it.spreadsheetId}|${it.range}`, valuesOf(fs.readFileSync(f, 'utf8')));
  }
  const reader = async (id: string, range: string) => {
    const v = map.get(`${id}|${range}`);
    if (!v) throw new Error('読み込み結果がありません');
    return v;
  };
  const at = today + 'T07:00:00+09:00';
  const sync = await syncAll(reader, { candidates: [], selections: [] }, new EventLog(), at);

  const store = new IngestStore();
  const csvDir = path.join(dir, p.csvDir);
  const files = fs.existsSync(csvDir) ? fs.readdirSync(csvDir).filter(f => /\.(csv|zip)$/i.test(f)).sort() : [];
  const lines = await ingestFiles(store, files.map(f => ({ name: f, data: async () => fs.readFileSync(path.join(csvDir, f)) })));
  const rejected: RejectedFile[] = lines.flatMap(l => (l.result.status === 'rejected' ? [{ name: l.name, reason: l.result.reason }] : []));

  const input = { snapshot: sync.snapshot, issues: sync.issues, status: sync.status, store, rejected, today, opt: { stdRate: 0.35, offerDenom: 'interview' as const } };
  const drafts = [...(isMonday(today) ? [weeklyDraft(input)] : []), ...dailyDrafts(input)];
  fs.writeFileSync(path.join(dir, 'drafts.json'), JSON.stringify(drafts, null, 2));
  return {
    today, monday: isMonday(today),
    sheets: sync.status.map(s => ({ ca: s.ca, ok: s.ok, candidates: s.candidates, selections: s.selections })),
    csv: { files: files.length, ingested: store.files.size, rejected: rejected.length },
    drafts: drafts.map(d => ({ to: d.to, subject: d.subject })),
  };
}

async function main() {
  const [cmd, dir, ...rest] = process.argv.slice(2);
  if (!dir) throw new Error('作業フォルダを指定してください');
  fs.mkdirSync(path.join(dir, 'sheets'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'csv'), { recursive: true });
  if (cmd === 'plan') {
    fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan(), null, 2));
    console.log(`plan.json を書きました（シートの範囲 ${plan().sheets.length}件）`);
  } else if (cmd === 'run') {
    const i = rest.indexOf('--today');
    console.log(JSON.stringify(await run(dir, i >= 0 ? rest[i + 1] : undefined), null, 2));
  } else throw new Error('plan か run を指定してください');
}

if (process.argv[1] && /job/.test(process.argv[1])) main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
