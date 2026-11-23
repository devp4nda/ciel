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

const ctx = await createOfficeServer({
  dbPath,
  dataDir,
  defaultWorkspacePath: defaultSandboxDir,
});

await ctx.app.listen({ port: PORT, host: HOST });
console.log(`Multi-Agent Orchestration Office API listening at http://${HOST}:${PORT}`);

const shutdown = async () => {
  await ctx.closeAll();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
