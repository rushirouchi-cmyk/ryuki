/** スナップショットを canvas に描いて PDF にする（表示だけ。数字は ReportSnapshot のまま） */
import { imagePdf, type PdfPage } from '../report/pdf';
import { fileBase, metaLines, tableOf, type ReportSnapshot } from '../report/snapshot';

const W = 1684, H = 1190, M = 70, FONT = '"Hiragino Sans","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';
const ROWS_PER_PAGE = 24;

async function jpeg(c: HTMLCanvasElement): Promise<Uint8Array> {
  const b = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.92));
  if (!b) throw new Error('PDFの画像を作れませんでした');
  return new Uint8Array(await b.arrayBuffer());
}

function page(draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#111'; g.textBaseline = 'middle';
  draw(g);
  return c;
}

export async function snapshotPdf(s: ReportSnapshot): Promise<Uint8Array> {
  const t = tableOf(s);
  const chunks: string[][][] = [];
  for (let i = 0; i < Math.max(1, t.rows.length); i += ROWS_PER_PAGE) chunks.push(t.rows.slice(i, i + ROWS_PER_PAGE));
  const pagesTotal = chunks.length + 1;
  const footer = (g: CanvasRenderingContext2D, n: number) => {
    g.font = `20px ${FONT}`; g.fillStyle = '#555'; g.textAlign = 'left';
    g.fillText(`${s.id}／定義の版 ${s.definitionVersion}／作成 ${s.createdAt.slice(0, 16).replace('T', ' ')}`, M, H - 40);
    g.textAlign = 'right'; g.fillText(`${n} / ${pagesTotal}`, W - M, H - 40); g.fillStyle = '#111';
  };
  const canvases: HTMLCanvasElement[] = chunks.map((rows, pi) => page(g => {
    g.font = `bold 40px ${FONT}`; g.textAlign = 'left';
    g.fillText(`採用実績（${s.dimensionLabel}）${s.periodLabel}`, M, M + 10);
    g.font = `22px ${FONT}`; g.fillStyle = '#444';
    g.fillText('「1〜4」は件数が1〜4、「非表示」は少数のため伏せた値。定義は最終ページ。', M, M + 60); g.fillStyle = '#111';
    const firstW = Math.min(620, Math.max(300, ...t.rows.map(r => r[0].length * 26 + 40)));
    const rest = (W - 2 * M - firstW) / (t.head.length - 1);
    const xs = t.head.map((_, i) => (i === 0 ? M : M + firstW + rest * (i - 1)));
    const rowH = 36;
    let y = M + 120;
    const line = (cells: string[], bold: boolean, bg?: string) => {
      if (bg) { g.fillStyle = bg; g.fillRect(M, y - rowH / 2, W - 2 * M, rowH); g.fillStyle = '#111'; }
      g.font = `${bold ? 'bold ' : ''}22px ${FONT}`;
      cells.forEach((v, i) => {
        if (i === 0) { g.textAlign = 'left'; g.fillText(fit(g, v, firstW - 20), xs[0] + 10, y); }
        else { g.textAlign = 'right'; g.fillText(v, xs[i] + rest - 10, y); }
      });
      g.strokeStyle = '#ccc'; g.beginPath(); g.moveTo(M, y + rowH / 2); g.lineTo(W - M, y + rowH / 2); g.stroke();
      y += rowH;
    };
    line(t.head, true, '#eef2f0');
    rows.forEach(r => line(r, false));
    if (pi === chunks.length - 1) line(t.total, true, '#f5f5f5');
    footer(g, pi + 1);
  }));
  canvases.push(page(g => {
    g.font = `bold 32px ${FONT}`; g.textAlign = 'left';
    g.fillText('版と定義', M, M + 10);
    let y = M + 70;
    g.font = `22px ${FONT}`;
    for (const [k, v] of metaLines(s)) { g.fillText(k, M, y); g.fillText(v, M + 260, y); y += 34; }
    y += 20; g.font = `bold 24px ${FONT}`; g.fillText('定義', M, y); y += 38; g.font = `21px ${FONT}`;
    for (const d of s.definitions) for (const l of wrap(g, '・' + d, W - 2 * M)) { g.fillText(l, M, y); y += 31; }
    footer(g, pagesTotal);
  }));
  const pages: PdfPage[] = [];
  for (const c of canvases) pages.push({ jpeg: await jpeg(c), width: c.width, height: c.height });
  return imagePdf(pages);
}

function fit(g: CanvasRenderingContext2D, s: string, w: number): string {
  if (g.measureText(s).width <= w) return s;
  let t = s;
  while (t.length > 1 && g.measureText(t + '…').width > w) t = t.slice(0, -1);
  return t + '…';
}
function wrap(g: CanvasRenderingContext2D, s: string, w: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const ch of s) {
    if (g.measureText(cur + ch).width > w) { out.push(cur); cur = '　' + ch; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export const pdfName = (s: ReportSnapshot) => fileBase(s) + '.pdf';
