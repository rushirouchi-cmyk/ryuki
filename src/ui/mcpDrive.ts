/**
 * プレビュー（Claudeのアーティファクト）用：閲覧者の Google Drive コネクタで、CSV置き場のフォルダ（src/jobs/config.ts）を読む（M6）。
 * 本番（Next.js）ではサーバー側で読む。応答の形は確かめきれていないため、取り出しは幅を持たせる（driveFilesOf・bytesOf）。
 */
import { DRIVE_FOLDER } from '../jobs/config';

interface McpNs { callTool(server: string, tool: string, input: unknown): Promise<{ payload?: unknown }> }

export const DRIVE_SERVER = 'Google Drive';
export interface DriveFile { id: string; name: string }
export interface DriveFolder { list(): Promise<DriveFile[]>; fetch(id: string): Promise<Uint8Array> }

const parse = (p: unknown): unknown => {
  if (typeof p !== 'string') return p;
  try { return JSON.parse(p); } catch { return p; }
};

/** search_files の応答から CSV・ZIP のファイルと次ページのトークンを取り出す */
export function driveFilesOf(payload: unknown): { files: DriveFile[]; next?: string } {
  const o = parse(payload) as Record<string, unknown> | null;
  const root = (o && typeof o === 'object' && 'content' in o && o.content && typeof o.content === 'object' && !Array.isArray(o.content) ? o.content : o) as Record<string, unknown> | null;
  const arr = (root?.files ?? root?.items ?? []) as Record<string, unknown>[];
  const files: DriveFile[] = [];
  for (const f of Array.isArray(arr) ? arr : []) {
    const id = String(f.id ?? f.fileId ?? '');
    const name = String(f.title ?? f.name ?? '');
    if (id && /\.(csv|zip)$/i.test(name)) files.push({ id, name });
  }
  const next = root?.nextPageToken;
  return { files, next: typeof next === 'string' && next ? next : undefined };
}

const B64 = /^[A-Za-z0-9+/_-]+={0,2}$/;
function b64(s: string): Uint8Array {
  const t = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const u = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i);
  return u;
}

/** download_file_content の応答から中身（base64）を探して取り出す。見つからなければ null */
export function bytesOf(payload: unknown): Uint8Array | null {
  const keys = ['blob', 'data', 'content', 'base64', 'contentBase64', 'bytes'];
  const seen = new Set<unknown>();
  const walk = (v: unknown): Uint8Array | null => {
    v = parse(v);
    if (typeof v === 'string') { const s = v.replace(/\s+/g, ''); return s.length && B64.test(s) ? b64(s) : null; }
    if (!v || typeof v !== 'object' || seen.has(v)) return null;
    seen.add(v);
    if (Array.isArray(v)) { for (const x of v) { const r = walk(x); if (r) return r; } return null; }
    const o = v as Record<string, unknown>;
    for (const k of keys) if (k in o) { const r = walk(o[k]); if (r) return r; }
    for (const k of ['resource', 'file', 'result']) if (k in o) { const r = walk(o[k]); if (r) return r; }
    return null;
  };
  return walk(payload);
}

/** 使えないときは null */
export async function mcpDriveFolder(folderId = DRIVE_FOLDER.id): Promise<DriveFolder | null> {
  if (typeof window === 'undefined' || !window.claude?.use) return null;
  const mcp = (await window.claude.use('mcp')) as McpNs | null;
  if (!mcp) return null;
  return {
    async list() {
      const out: DriveFile[] = [];
      const seen = new Set<string>();
      let pageToken: string | undefined;
      for (let i = 0; i < 20; i++) {
        const r = await mcp.callTool(DRIVE_SERVER, 'search_files', {
          query: `parentId = '${folderId}' and trashed = false`, pageSize: 100, excludeContentSnippets: true, ...(pageToken ? { pageToken } : {}),
        });
        const { files, next } = driveFilesOf(r.payload);
        for (const f of files) if (!seen.has(f.id)) { seen.add(f.id); out.push(f); }
        if (!next || !files.length) break;
        pageToken = next;
      }
      return out;
    },
    async fetch(id) {
      const r = await mcp.callTool(DRIVE_SERVER, 'download_file_content', { fileId: id });
      const b = bytesOf(r.payload);
      if (!b) throw new Error('ファイルの中身を受け取れませんでした');
      return b;
    },
  };
}
