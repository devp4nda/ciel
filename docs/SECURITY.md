# Ciel Security & Verification Guide

This document summarizes the security hardening controls implemented after the `v0.1.0` review, the current `npm audit` dependency status, and CI/manual verification coverage.

---

## 1. Security Controls Implemented

### Safe Windows Codex Subprocess Launch (`server/src/runtimes/codexLauncher.ts`, `codexCli.ts`, `profiles/manager.ts`)
- **No Shell Execution:** All Codex spawns (`codex exec`, `codex login`, `codex login status`, `codex --version`) execute with **`shell: false`**.
- **Trusted Executable Resolution:** `resolveTrustedCodexCommand()` validates `CIEL_CODEX_PATH` or locates `codex.exe` / parses npm `codex.cmd` shims on Windows directly to the underlying `.js` CLI entrypoint run via `process.execPath` — refusing to invoke `.cmd`/`.bat`/`.ps1` batch interpreters.
- **Prompt Delivery Over `stdin`:** Mission prompts and human revision feedback are streamed over UTF-8 `stdin` (`codex exec ... -`), never passed as command-line arguments.
- **Strict Argument Validation:** Model identifiers must match `^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$`, `CODEX_HOME` paths are validated inside `<dataDir>/profiles`, and `--sandbox read-only` remains fixed for agent stages.

### Local API & WebSocket Protection (`server/src/security/auth.ts`, `server/src/app.ts`, `desktop/src/main.ts`, `client/src/api/client.ts`)
- **Loopback Binding + Host/Origin Policy:** Desktop Fastify server binds strictly to `127.0.0.1` (`port: 0`), validates `Host` and `Origin` headers on every HTTP and WebSocket request, and disables dev CORS bootstrap (`devOriginBootstrap: false`) in packaged Electron builds.
- **Short-Lived Per-Session Credentials:** Desktop sessions obtain a 32-byte random CSPRNG Bearer token over Electron IPC (`office:get-session-token`), gated by `event.senderFrame.url` origin verification.
- **Zero Persistent/URL Token Exposure:** Session tokens are stored strictly in renderer memory (never `localStorage`, `sessionStorage`, URL query strings, or server logs); query parameters containing `token=` / `access_token=` are rejected (`401` / WS `1008`).
- **First-Frame WebSocket Auth:** `/ws` rejects unauthorized upgrades and closes unauthenticated sockets with `1008` without emitting any snapshots, agent transcripts, or bus events until `{ type: "auth", token }` verifies.

### Reviewable, Validated, Atomic & Recoverable File Writes (`server/src/tools/workspace.ts`, `db/store.ts`, `orchestrator/pipeline.ts`)
- **Mandatory Per-File Diff Review:** Both `full` and `quick_edit` modes pause for explicit human diff review before any byte touches the target workspace.
- **Fail-Closed Approvals:** `POST /api/missions/:id/approval` requires an explicit array of known pending change IDs (`approvedChangeIds`), treats `[]` as zero writes (never "approve all"), and rejects missing, malformed, duplicate, or unknown IDs (`400`).
- **Pre-Stage Validation:** Rejects invalid actions, duplicate canonical paths (case-insensitive on Windows), traversal/symlink escapes outside the workspace root, creates on existing files, and modifies/deletes on missing files.
- **Pre-Apply Drift & Conflict-Safe Undo:** Captures SHA-256 fingerprints at staging time, checks disk state before writing (`409 Conflict` if changed during review), persists durable `write_batches` + `file_backups` rows in SQLite *before* writing file #1, performs atomic sibling-temp-file + `fsync` + `rename` writes, and aborts Undo with `409 Conflict` if any file was modified externally since Ciel wrote it (preserving newer user edits).

### Usage-Limit Resume Within Policy (`server/src/orchestrator/pipeline.ts`, `client/`)
- On Codex usage limits, completed stages remain persisted and the mission pauses (`paused_limit`).
- Resuming (`POST /api/missions/:id/resume-after-limit`) runs strictly on the **same profile** once cooldown resets or status is ready (skipping completed and skipped stages). Standby account-switching prompts on limit were removed while normal manual profile activation remains separate.

---

## 2. Dependency Audit Status (`npm audit`)

After upgrading **Electron (`45.4.1`)**, **Vitest (`5.1.1`)**, and **`diff` (`9.0.0`)** and regenerating `package-lock.json`:

- **Production / Runtime Audit (`npm audit --omit=dev`):** **0 vulnerabilities** (`0` critical, `0` high, `0` moderate, `0` low).
- **Full Monorepo Audit (`npm audit`):** **0 critical**, **0 high**, **6 moderate** advisories:
  - All 6 moderate advisories stem from **`minimatch`** (`GHSA-g3hv-75wg-m249`, ReDoS via globparts amplification) pulled in solely by **`electron-builder` / `app-builder-lib` / `@electron/universal` / `dmg-builder`** during local/CI `.exe` packaging.
  - These packaging devDependencies are **excluded from the packaged Electron runtime** (`electron-builder.json` `"files"` ships only `dist/**/*`, `assets/**/*`, `package.json`, and `"!node_modules/**/*"`).

---

## 3. Automated CI vs. Manual Verification

- **Automated Windows Packaged E2E (`.github/workflows/ci.yml` → `windows-package-e2e`):**
  - Builds both `Ciel-0.1.0-portable.exe` and `Ciel-Setup-0.1.0.exe` on `windows-latest`.
  - Runs `node desktop/scripts/verify-packaged.mjs` launching packaged `Ciel.exe` with `CIEL_CODEX_PATH` pointing to `desktop/scripts/codex-test-double.mjs` to exercise no-shell process spawning, `stdin` prompt transport, `login status`, IPC session auth, unauthorized HTTP/WS rejection, Quick Edit diff review, malformed vs. valid approval, atomic file write, and Undo.
- **Manual Verification Still Required:**
  - Interactive live ChatGPT Plus browser OAuth (`codex login`) against a real `@openai/codex` installation and interactive visual smoke testing of the desktop Electron window on Windows.
