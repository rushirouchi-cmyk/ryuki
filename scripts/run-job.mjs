// 定期処理のコマンド（src/jobs/cli.ts）を esbuild でまとめて実行する。使い方は docs/OPERATIONS.md
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';

fs.mkdirSync('.cache', { recursive: true });
await build({ entryPoints: ['src/jobs/cli.ts'], bundle: true, platform: 'node', format: 'esm', outfile: '.cache/job.mjs', packages: 'external', logLevel: 'warning' });
process.argv[1] = '.cache/job.mjs';
await import(pathToFileURL('.cache/job.mjs').href);
