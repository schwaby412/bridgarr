// Bundles the React front end into web/dist with esbuild.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const watch = process.argv.includes('--watch');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
fs.copyFileSync(path.join(here, 'index.html'), path.join(dist, 'index.html'));
fs.copyFileSync(path.join(here, 'favicon.svg'), path.join(dist, 'favicon.svg'));
fs.cpSync(path.join(here, 'fonts'), path.join(dist, 'fonts'), { recursive: true });

const options = {
  entryPoints: [path.join(here, 'src/main.jsx')],
  bundle: true,
  outdir: path.join(dist, 'assets'),
  entryNames: 'app',
  format: 'esm',
  jsx: 'automatic',
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  target: ['es2020'],
  define: { 'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production') },
  external: ['/fonts/*'],
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('[build] watching for changes…');
} else {
  await esbuild.build(options);
}
