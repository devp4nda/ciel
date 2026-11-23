import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOfficeServer } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const dataDir = path.join(rootDir, '.data');
const dbPath = path.join(dataDir, 'office.db');
const defaultSandboxDir = path.join(dataDir, 'sandbox-workspace');

fs.mkdirSync(defaultSandboxDir, { recursive: true });
const starterReadme = path.join(defaultSandboxDir, 'README.md');
if (!fs.existsSync(starterReadme)) {
  fs.writeFileSync(
    starterReadme,
    '# Sandbox Workspace\n\nDefault safe target directory for Multi-Agent Orchestration Office trials.\n',
    'utf8',
  );
}

const PORT = Number(process.env.PORT ?? 4177);
const HOST = '127.0.0.1';
const devOrigins = (process.env.CIEL_DEV_ORIGINS ?? 'http://127.0.0.1:5177,http://localhost:5177')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const ctx = await createOfficeServer({
  dbPath,
  dataDir,
  defaultWorkspacePath: defaultSandboxDir,
  allowedOrigins: devOrigins,
  devOriginBootstrap: true,
  codexExecutable: process.env.CIEL_CODEX_PATH || undefined,
});

await ctx.app.listen({ port: PORT, host: HOST });
console.log(`Ciel development API listening at http://${HOST}:${PORT}`);

const shutdown = async () => {
  await ctx.closeAll();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
