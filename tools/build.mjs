// 빌드: src/main.js (+ three.js) → game.js 한 파일.   npm run build
import { build } from 'esbuild';
import { statSync } from 'node:fs';

await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  minify: !process.argv.includes('--dev'),
  sourcemap: false,
  format: 'iife',
  target: ['es2020'],
  outfile: 'game.js',
  legalComments: 'none',
  logLevel: 'warning',
});
console.log(`game.js ${(statSync('game.js').size / 1024).toFixed(0)} KB`);
