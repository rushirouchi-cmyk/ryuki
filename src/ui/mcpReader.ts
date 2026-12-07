/**
 * プレビュー（Claudeのアーティファクト）用：閲覧者の Google Sheets コネクタでシートを読む。
 * 本番（Next.js）ではサーバー側の Google API に置き換える。
 */
import type { SheetReader, SheetWriter } from '../sync/sources';

interface McpNs { callTool(server: string, tool: string, input: unknown): Promise<{ payload?: unknown }> }
declare global { interface Window { claude?: { use(name: string): Promise<unknown> } } }

export const SHEETS_SERVER = 'Google Sheets';

function valuesOf(p: unknown): string[][] {
  let x: unknown = p;
  if (typeof x === 'string') { try { x = JSON.parse(x); } catch { return []; } }
  const o = x as { values?: unknown; content?: { values?: unknown } } | null;
  const v = o?.values ?? o?.content?.values ?? [];
  return Array.isArray(v) ? v.map(r => (Array.isArray(r) ? r.map(c => (c == null ? '' : String(c))) : [])) : [];
}

/** 使えないときは null */
export async function mcpReader(): Promise<SheetReader | null> {
  if (typeof window === 'undefined' || !window.claude?.use) return null;
  const mcp = (await window.claude.use('mcp')) as McpNs | null;
  if (!mcp) return null;
  return async (spreadsheetId, range) => {
    const r = await mcp.callTool(SHEETS_SERVER, 'get_values', { spreadsheetId, range });
    return valuesOf(r.payload);
  };
}

/** 書き込み（顧客管理画面）。閲覧者の Google 権限で update_values を呼ぶ。使えないときは null */
export async function mcpWriter(): Promise<SheetWriter | null> {
  if (typeof window === 'undefined' || !window.claude?.use) return null;
  const mcp = (await window.claude.use('mcp')) as McpNs | null;
  if (!mcp) return null;
  return async (spreadsheetId, range, values) => {
    const r = await mcp.callTool(SHEETS_SERVER, 'update_values', { spreadsheetId, range, values });
    let p: unknown = r?.payload;
    if (typeof p === 'string') { try { p = JSON.parse(p); } catch { /* 文字列のまま */ } }
    const o = p as { error?: unknown; content?: { error?: unknown } } | null;
    if (o && (o.error || o.content?.error)) throw new Error('シートに書き込めませんでした（権限を確認してください）');
  };
}
