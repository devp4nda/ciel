import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const releaseDir = path.join(desktopDir, 'release');
const unpackedExe = path.join(releaseDir, 'win-unpacked', 'Ciel.exe');
const portableExe = path.join(releaseDir, 'Ciel-0.1.0-portable.exe');
const installerExe = path.join(releaseDir, 'Ciel-Setup-0.1.0.exe');
const codexDouble = path.join(desktopDir, 'scripts', 'codex-test-double.mjs');
const asarMain = path.join(releaseDir, 'win-unpacked', 'resources', 'app.asar', 'dist', 'main.cjs');

for (const reqFile of [unpackedExe, portableExe, installerExe, codexDouble]) {
  if (!fs.existsSync(reqFile)) {
    throw new Error(`Missing required packaged artifact: ${reqFile}`);
  }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ciel-pkg-e2e-'));
const tmpUserData = path.join(tmpRoot, 'userdata');
const tmpTargetWs = path.join(tmpRoot, 'workspace');
const reportFile = path.join(tmpRoot, 'report.json');
const runnerScript = path.join(tmpRoot, 'run-asar-checks.cjs');

fs.mkdirSync(tmpUserData, { recursive: true });
fs.mkdirSync(tmpTargetWs, { recursive: true });
fs.writeFileSync(path.join(tmpTargetWs, 'README.md'), '# Packaged CI Workspace\n', 'utf8');

const harnessCode = `
delete process.env.ELECTRON_RUN_AS_NODE;
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const reportFile = ${JSON.stringify(reportFile)};
const tmpUserData = ${JSON.stringify(tmpUserData)};
const tmpTargetWs = ${JSON.stringify(tmpTargetWs)};
const asarMain = ${JSON.stringify(asarMain)};

process.on('uncaughtException', (err) => {
  fs.writeFileSync(reportFile, JSON.stringify({ ok: false, uncaught: String(err && err.stack || err) }));
  process.exit(1);
});

const ipcHandlers = new Map();
const origLoad = Module._load;

Module._load = function (req, parent, isMain) {
  if (req === 'electron') {
    return {
      app: {
        setName: () => {},
        requestSingleInstanceLock: () => true,
        on: () => {},
        quit: () => {},
        exit: () => {},
        getPath: () => tmpUserData,
        whenReady: () => Promise.resolve(),
      },
      BrowserWindow: class {
        constructor(opts) {
          this.opts = opts;
          this.webContents = {
            setWindowOpenHandler: () => {},
            on: () => {},
          };
        }
        async loadURL(appUrl) {
          try {
            const origin = new URL(appUrl).origin;

            // 1. HTML shell + compiled bundle check
            const html = await fetch(appUrl).then((r) => r.text());
            if (!html.includes('<title>Ciel — Multi-Agent Office</title>')) {
              throw new Error('Unexpected HTML title');
            }
            const assetMatch = html.match(/src="(\\/assets\\/[^"]+\\.js)"/);
            if (!assetMatch) throw new Error('Missing Vite JS entry script');
            const jsRes = await fetch(appUrl + assetMatch[1]);
            if (jsRes.status !== 200) throw new Error('Expected 200 for JS asset, got ' + jsRes.status);

            // 2. Reject unauthenticated HTTP routes
            for (const p of ['/api/health', '/api/snapshot', '/api/profiles', '/api/projects', '/api/missions', '/api/workspace/tree']) {
              const unauth = await fetch(appUrl + p);
              if (unauth.status !== 401) {
                throw new Error('Expected 401 on unauthenticated ' + p + ', got ' + unauth.status);
              }
            }

            // 3. Reject untrusted IPC sender origin & issue real desktop session token for app origin
            const tokenHandler = ipcHandlers.get('office:get-session-token');
            if (!tokenHandler) throw new Error('IPC handler office:get-session-token missing');
            let rejectedEvilIpc = false;
            try {
              await tokenHandler({ senderFrame: { url: 'https://evil.example/page.html' } });
            } catch {
              rejectedEvilIpc = true;
            }
            if (!rejectedEvilIpc) throw new Error('IPC did not reject untrusted origin');

            const issued = await tokenHandler({ senderFrame: { url: appUrl } });
            if (!issued || typeof issued.token !== 'string') {
              throw new Error('IPC failed to issue session token');
            }
            const authHeaders = {
              Authorization: 'Bearer ' + issued.token,
              'Content-Type': 'application/json',
            };

            // 4. Reject unauthenticated WebSocket & URL token, accept first-frame auth
            const wsUrl = appUrl.replace(/^http/, 'ws') + '/ws';
            const unauthWs = new WebSocket(wsUrl);
            const unauthResult = await new Promise((resolve) => {
              const msgs = [];
              unauthWs.onopen = () => unauthWs.send(JSON.stringify({ type: 'auth', token: 'invalid' }));
              unauthWs.onmessage = (e) => msgs.push(String(e.data));
              unauthWs.onclose = (ev) => resolve({ msgs, code: ev.code });
            });
            if (unauthResult.msgs.length !== 0 || unauthResult.code !== 1008) {
              throw new Error('Unauthorized WS leaked events or returned unexpected code: ' + JSON.stringify(unauthResult));
            }

            const ws = new WebSocket(wsUrl);
            const snapEvent = await new Promise((resolve, reject) => {
              const seen = [];
              ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: issued.token }));
              ws.onmessage = (e) => {
                const parsed = JSON.parse(String(e.data));
                seen.push(parsed);
                if (parsed.type === 'snapshot') resolve(parsed);
              };
              ws.onerror = reject;
              setTimeout(() => reject(new Error('WS auth snapshot timeout')), 4000);
            });
            ws.close();

            // 5. Controlled Codex test double sign-in check + live codex Quick Edit mission dispatch
            const refreshRes = await fetch(appUrl + '/api/profiles/plus-1/refresh', {
              method: 'POST',
              headers: authHeaders,
              body: '{}',
            });
            const refreshedProfile = await refreshRes.json();
            if (refreshRes.status !== 200 || refreshedProfile.authStatus !== 'authenticated') {
              throw new Error('Expected test-double profile authenticated, got: ' + JSON.stringify(refreshedProfile));
            }

            const startRes = await fetch(appUrl + '/api/missions', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({
                prompt: 'Update helper cleanly & | %TEMP% ^ "quotes"',
                workspacePath: tmpTargetWs,
                runtimeMode: 'codex',
                workflowMode: 'quick_edit',
                webSearchEnabled: false,
              }),
            });
            const created = await startRes.json();
            if (startRes.status !== 201) {
              throw new Error('Mission start failed: ' + JSON.stringify(created));
            }

            let mission = created;
            for (let i = 0; i < 60; i++) {
              mission = await fetch(appUrl + '/api/missions/' + created.id, { headers: authHeaders }).then((r) => r.json());
              if (mission.status === 'waiting_approval' || mission.status === 'failed') break;
              await new Promise((r) => setTimeout(r, 100));
            }
            if (mission.status !== 'waiting_approval') {
              throw new Error('Expected waiting_approval for Quick Edit diff review, got: ' + JSON.stringify(mission));
            }
            if (!mission.stagedChanges || mission.stagedChanges.length !== 1) {
              throw new Error('Expected 1 staged file change');
            }
            const stagedTarget = path.join(tmpTargetWs, mission.stagedChanges[0].relativePath);
            if (fs.existsSync(stagedTarget)) {
              throw new Error('Staged file must not touch disk before explicit approval');
            }

            // 6. Malformed approval must fail closed (400)
            const badApprove = await fetch(appUrl + '/api/missions/' + mission.id + '/approval', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({ decision: 'approve' }),
            });
            if (badApprove.status !== 400) {
              throw new Error('Expected 400 for malformed approval missing approvedChangeIds');
            }

            // 7. Explicit per-file approval writes file atomically & captures Undo backup
            const approveRes = await fetch(appUrl + '/api/missions/' + mission.id + '/approval', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({
                decision: 'approve',
                approvedChangeIds: [mission.stagedChanges[0].id],
              }),
            });
            const approvedMission = await approveRes.json();
            if (approveRes.status !== 200 || approvedMission.status !== 'completed' || !approvedMission.hasUndoBackup) {
              throw new Error('Approval failed: ' + JSON.stringify(approvedMission));
            }
            if (!fs.existsSync(stagedTarget)) {
              throw new Error('Approved file was not written to workspace');
            }

            // 8. Undo restores cleanly
            const undoRes = await fetch(appUrl + '/api/missions/' + mission.id + '/undo', {
              method: 'POST',
              headers: authHeaders,
              body: '{}',
            });
            const undone = await undoRes.json();
            if (undoRes.status !== 200 || fs.existsSync(stagedTarget)) {
              throw new Error('Undo failed to remove created file: ' + JSON.stringify(undone));
            }

            // 9. Project Context Pack & account-switch Lead turn continuity
            const createProjRes = await fetch(appUrl + '/api/projects', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({
                name: 'Packaged Continuity Project',
                workspacePath: tmpTargetWs,
                summary: 'Packaged verification project summary.',
                decisions: ['Keep context local across switches'],
                activeGoals: ['Verify packaged Lead Desk turn'],
              }),
            });
            const createdProj = await createProjRes.json();
            if (createProjRes.status !== 201 || !createdProj.id) {
              throw new Error('Failed to create packaged verification project: ' + JSON.stringify(createdProj));
            }

            await fetch(appUrl + '/api/profiles/plus-2/refresh', { method: 'POST', headers: authHeaders, body: '{}' });
            await fetch(appUrl + '/api/profiles/plus-2/activate', { method: 'POST', headers: authHeaders, body: '{}' });

            const leadMsgRes = await fetch(appUrl + '/api/projects/' + createdProj.id + '/messages', {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({
                content: 'Summarize our packaged continuity goal.',
                runtimeMode: 'codex',
                leadMode: 'direct_chat',
                webSearchEnabled: false,
              }),
            });
            if (leadMsgRes.status !== 201) {
              throw new Error('Packaged project Lead turn failed: ' + leadMsgRes.status);
            }

            let projDetail = null;
            for (let i = 0; i < 60; i++) {
              projDetail = await fetch(appUrl + '/api/projects/' + createdProj.id, { headers: authHeaders }).then((r) => r.json());
              if (projDetail.messages && projDetail.messages.length >= 2 && projDetail.messages.every((m) => m.status === 'completed')) {
                break;
              }
              await new Promise((r) => setTimeout(r, 80));
            }
            if (!projDetail || !projDetail.messages || projDetail.messages.length < 2 || projDetail.messages[1].status !== 'completed') {
              throw new Error('Packaged Lead reply did not settle: ' + JSON.stringify(projDetail));
            }
            if (projDetail.messages[1].profileId !== 'plus-2') {
              throw new Error('Expected switched profile plus-2 on Lead reply, got: ' + projDetail.messages[1].profileId);
            }

            fs.writeFileSync(
              reportFile,
              JSON.stringify({
                ok: true,
                origin,
                snapshotWorkspace: snapEvent.snapshot.defaultWorkspacePath,
                authenticatedHint: refreshedProfile.accountHint,
                missionId: mission.id,
                approvedPath: mission.stagedChanges[0].relativePath,
                restoredPaths: undone.restoredPaths,
                projectId: createdProj.id,
                leadProfileId: projDetail.messages[1].profileId,
              }),
            );
          } catch (err) {
            fs.writeFileSync(reportFile, JSON.stringify({ ok: false, err: String(err && err.stack || err) }));
          } finally {
            process.exit(0);
          }
        }
        on() {}
      },
      dialog: {
        showErrorBox: (t, m) => {
          fs.writeFileSync(reportFile, JSON.stringify({ ok: false, dialog: t + ': ' + m }));
          process.exit(1);
        },
        showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      },
      ipcMain: {
        handle: (channel, fn) => ipcHandlers.set(channel, fn),
      },
      shell: { openExternal: async () => {} },
    };
  }
  return origLoad.apply(this, arguments);
};

require(asarMain);
`;

fs.writeFileSync(runnerScript, harnessCode, 'utf8');

try {
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(unpackedExe, [runnerScript], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        CIEL_CODEX_PATH: codexDouble,
      },
      stdio: 'inherit',
      shell: false,
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Timed out waiting for packaged Ciel E2E verification'));
    }, 20_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });

  if (exitCode !== 0) {
    throw new Error(`Packaged Ciel verification exited with code ${exitCode}`);
  }
  if (!fs.existsSync(reportFile)) {
    throw new Error('Verification report file was not created by packaged binary.');
  }

  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  if (!report.ok) {
    throw new Error(`Packaged verification failed: ${JSON.stringify(report)}`);
  }

  console.log('Packaged Ciel E2E verification PASSED:');
  console.log(JSON.stringify(report, null, 2));
} finally {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    // Best-effort temp cleanup on Windows file locks
  }
}
