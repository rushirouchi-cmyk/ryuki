/**
 * 生成したファイルを閲覧者に渡す。アーティファクトでは downloads 機能（閲覧者が確認して保存）、
 * それ以外（Next.js など）ではリンクのダウンロードを使う。
 */
type Downloads = { save(r: { filename: string; data: Uint8Array | string | Blob }): Promise<{ status: string }> };
type ClaudeWin = { claude?: { use(name: string): Promise<unknown> } };

let cached: Promise<Downloads | null> | null = null;
function downloads(): Promise<Downloads | null> {
  const c = (window as unknown as ClaudeWin).claude;
  if (!c) return Promise.resolve(null);
  cached ??= c.use('downloads').then(d => (d as Downloads | null) ?? null).catch(() => null);
  return cached;
}

/** 保存できたら 'saved'、閲覧者が断ったら 'declined'、保存できない環境なら 'unavailable' */
export async function saveFile(filename: string, data: Uint8Array): Promise<'saved' | 'declined' | 'unavailable' | 'error'> {
  const d = await downloads();
  if (d) {
    try { await d.save({ filename, data: data.slice() }); return 'saved'; }
    catch (e) {
      const code = (e as { code?: string })?.code;
      return code === 'declined' ? 'declined' : code === 'rate_limited' || code === 'bad_request' ? 'error' : 'unavailable';
    }
  }
  if ((window as unknown as ClaudeWin).claude) return 'unavailable';
  const url = URL.createObjectURL(new Blob([data.slice().buffer as ArrayBuffer]));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'saved';
}
