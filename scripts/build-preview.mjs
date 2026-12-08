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
<meta name="claude:search" content="採用の数字を一画面で見る社内向けの試作管理画面。CA別の転職者管理シートを読み込んで面談・着座率・推薦率・内定・入社・売上をCA別と流入元別に集計し、要対応の一覧を出す。顧客管理タブでは候補者をステージ別に並べ、氏名の入力や進捗の更新をシートに書き戻せる。職種コード表の版と仮コード・確定コードの一致率も見られる。IndeedとAirワークのCSVはDriveの置き場フォルダから自動で読むかドロップで入れると広告の週次・求人別の表と整合チェックも出る。外部提出用に流入元別・職種別の実績を固定してxlsx・PDFで保存できる。緑のアクセントの落ち着いた管理画面。">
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
