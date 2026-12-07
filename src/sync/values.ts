/** コネクタ（get_values）の返り値から2次元配列を取り出す。{values} / {content:{values}} / JSON文字列のどれでも受ける */
export function valuesOf(p: unknown): string[][] {
  let x: unknown = p;
  if (typeof x === 'string') { try { x = JSON.parse(x); } catch { return []; } }
  const o = x as { values?: unknown; content?: { values?: unknown } } | null;
  const v = o?.values ?? o?.content?.values ?? [];
  return Array.isArray(v) ? v.map(r => (Array.isArray(r) ? r.map(c => (c == null ? '' : String(c))) : [])) : [];
}
