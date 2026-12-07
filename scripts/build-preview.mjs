// 画面を1つのHTMLにまとめる（外部サーバーなしで開けるプレビュー用）。出力：preview-dist/index.html
import { build } from 'esbuild';
import fs from 'node:fs';

const r = await build({
  entryPoints: ['src/ui/preview.tsx'], bundle: true, minify: true, write: false, format: 'iife',
  jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'none',
});
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync('src/ui/styles.css', 'utf8');
const html = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>採用KPI管理（試作）</title>
<meta name="claude:search" content="求人広告の運用数字を確認する社内向けの試作画面。IndeedとAirワークのCSVやZIPをドロップすると、週次レポート、求人別・クライアント別の表、Airワークの期間集計、整合チェックが表示される。落ち着いた緑のアクセントの管理画面で、データはブラウザ内だけで集計される。">
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script>${js}</script>
</body>
</html>
`;
fs.mkdirSync('preview-dist', { recursive: true });
fs.writeFileSync('preview-dist/index.html', html);
console.log('preview-dist/index.html', (html.length / 1024).toFixed(0) + ' KB');
