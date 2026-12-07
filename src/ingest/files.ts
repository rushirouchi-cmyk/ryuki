/** CSV・ZIP の取り込み（画面のドロップ・Drive フォルダ・定期処理で共通）。同じ中身は IngestStore 側で二重に数えない */
import JSZip from 'jszip';
import type { IngestResult, IngestStore } from './store';
import { rangeFromName, type Period } from './util';

export interface LogLine { name: string; result: IngestResult }
/** 取り込む1件：ファイル名と中身（ZIPなら中のCSVを開く） */
export interface InFile { name: string; data: () => Promise<ArrayBuffer | Uint8Array> }

/** CSV・ZIP をまとめて取り込む（ドロップと Drive フォルダで共通）。同じ中身は store 側で二重に数えない */
export async function ingestFiles(store: IngestStore, files: InFile[], manual?: Period): Promise<LogLine[]> {
  const lines: LogLine[] = [];
  const one = (name: string, text: string, outer?: string) => {
    const p = rangeFromName(name) ?? (outer ? rangeFromName(outer) : null) ?? manual;
    lines.push({ name, result: store.ingest(name, text, p ?? undefined) });
  };
  for (const f of files) {
    try {
      const buf = await f.data();
      if (/\.zip$/i.test(f.name)) {
        const z = await JSZip.loadAsync(buf);
        for (const e of Object.values(z.files)) if (!e.dir && /\.csv$/i.test(e.name)) one(e.name, await e.async('string'), f.name);
      } else one(f.name, new TextDecoder('utf-8').decode(buf));
    } catch {
      lines.push({ name: f.name, result: { status: 'rejected', reason: 'ファイルを読めませんでした' } });
    }
  }
  return lines;
}

