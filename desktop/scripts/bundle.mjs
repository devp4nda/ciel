import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(desktopDir, '..');
const distDir = path.join(desktopDir, 'dist');
const clientDistSrc = path.join(rootDir, 'client', 'dist');
const clientDistDest = path.join(distDir, 'client');

fs.mkdirSync(distDir, { recursive: true });

// 1. Generate crisp pixel-art icon assets
execFileSync(process.execPath, [path.join(__dirname, 'generate-icon.mjs')], { stdio: 'inherit' });

// 2. Bundle Electron main process + Fastify/SQLite server into single CJS entry (no monorepo symlink issues in asar)
await esbuild.build({
  entryPoints: [path.join(desktopDir, 'src', 'main.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: path.join(distDir, 'main.cjs'),
  external: ['electron', 'node:sqlite', 'bufferutil', 'utf-8-validate'],
  sourcemap: false,
});

// 3. Bundle Electron preload script as sandbox-safe CJS
await esbuild.build({
  entryPoints: [path.join(desktopDir, 'src', 'preload.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: path.join(distDir, 'preload.cjs'),
  external: ['electron'],
  sourcemap: false,
});

// 4. Copy compiled Vite React frontend into desktop/dist/client
if (!fs.existsSync(clientDistSrc)) {
  throw new Error(`Missing built frontend at ${clientDistSrc}. Run "npm run build" from project root first.`);
}
fs.rmSync(clientDistDest, { recursive: true, force: true });
fs.cpSync(clientDistSrc, clientDistDest, { recursive: true });

console.log('Desktop bundle ready: dist/main.cjs, dist/preload.cjs, dist/client/');
