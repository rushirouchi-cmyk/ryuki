/**
 * 冪等な取り込み（メモリ上の版）。
 * - 同じ内容のファイル（SHA-256一致）は2回目以降は何もしない。
 * - レコードはIDで上書きするので、期間が重なる別ファイルを入れても二重計上しない。
 * - Indeed日次は「日付」ごとに各項目の大きい方を採る（日次レポートと費用レポートの両方に同じ日が出るため。旧版 test.js と同じ扱い）。
 * DB（ingest_files ほか）に載せ替える時もこの規則を保つ。生ファイルの保存は Storage 側で行う（ここでは持たない）。
 */
import { createHash } from 'node:crypto';
import { detect, type FileKind } from './detect.js';
import {
  airAds, airApplicants, airJobs, indeedApplicants, indeedDaily, indeedJobs,
  type AdDaily, type AdJob, type AirAd, type AirApplicant, type IndeedApplicant,
} from './parsers.js';
import { parseCSV, rangeFromName, type Period } from './util.js';

export interface IngestFile { hash: string; name: string; kind: FileKind; period: Period | null; rowCount: number }
export type IngestResult =
  | { status: 'imported'; file: IngestFile }
  | { status: 'duplicate'; file: IngestFile }
  | { status: 'rejected'; reason: string };

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

export class IngestStore {
  readonly files = new Map<string, IngestFile>();
  readonly indeedDaily = new Map<string, AdDaily>();
  readonly jobs = new Map<string, AdJob>();
  readonly airAds = new Map<string, AirAd>();
  readonly indeedApplicants = new Map<string, IndeedApplicant>();
  readonly airApplicants = new Map<string, AirApplicant>();

  /** period は求人別・Air広告で必要。省略時はファイル名の YYYYMMDD_YYYYMMDD から読む */
  ingest(name: string, text: string, period?: Period): IngestResult {
    const h = sha256(text);
    const seen = this.files.get(h);
    if (seen) return { status: 'duplicate', file: seen };

    const rows = parseCSV(text);
    if (!rows.length) return { status: 'rejected', reason: '行がありません' };
    const d = detect(Object.keys(rows[0]), name);
    const p = period ?? rangeFromName(name);

    switch (d.kind) {
      case 'indeed_daily':
        for (const r of indeedDaily(rows)) {
          const o = this.indeedDaily.get(r.date);
          this.indeedDaily.set(r.date, o ? {
            ...o, imp: Math.max(o.imp, r.imp), clk: Math.max(o.clk, r.clk), st: Math.max(o.st, r.st),
            app: Math.max(o.app, r.app), cost: Math.max(o.cost, r.cost),
          } : r);
        }
        break;
      case 'indeed_jobs':
      case 'air_jobs': {
        if (!p) return { status: 'rejected', reason: '求人別ファイルの期間が分かりません（ファイル名に YYYYMMDD_YYYYMMDD を含めるか期間を指定）' };
        for (const j of (d.kind === 'indeed_jobs' ? indeedJobs : airJobs)(rows, p)) this.jobs.set(j.id, j);
        break;
      }
      case 'air_ads':
        for (const a of airAds(rows, d.dist ?? 'all', p)) this.airAds.set(a.id, a);
        break;
      case 'indeed_applicants':
        for (const a of indeedApplicants(rows)) this.indeedApplicants.set(a.id, a);
        break;
      case 'air_applicants':
        for (const a of airApplicants(rows)) this.airApplicants.set(a.id, a);
        break;
      default:
        return { status: 'rejected', reason: '列名からファイル種別を判定できません' };
    }
    const file: IngestFile = { hash: h, name, kind: d.kind, period: p, rowCount: rows.length };
    this.files.set(h, file);
    return { status: 'imported', file };
  }
}
