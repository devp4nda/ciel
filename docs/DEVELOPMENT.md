# Ciel Development Guide

This guide covers setting up the **Ciel** monorepo locally, running tests, and building portable/installer `.exe` packages on Windows.

---

## 1. Prerequisites

- **Node.js `>= 22.13`** (required for built-in `node:sqlite` `DatabaseSync` and aligned with Electron 35's embedded Node runtime)
- **npm `>= 10`**
- **Git** (optional: **GitHub CLI (`gh`)** for managing releases)
- **Optional — OpenAI Codex CLI (`@openai/codex`)**: Required only if you want to test **Live ChatGPT Plus** mode against real OpenAI sessions. Offline **Demo Simulation** mode and all automated Vitest suites work with zero external APIs or CLI installs.

---

## 2. Initial Setup

```powershell
git clone <your-repo-url>
cd multi-agent-office
npm install
```

Start live browser development mode (API server on `127.0.0.1:4177`, Vite client on `127.0.0.1:5177`):

```powershell
npm run dev
```

Or run the desktop shell directly against a built workspace:

```powershell
npm run desktop:dev
```

---

## 3. Workspace Commands

Run all commands from the repository root (`multi-agent-office/`):

```powershell
npm run build         # Compile @mao/shared, @mao/server, and build client/dist via Vite
npm run typecheck     # Strict tsc --noEmit across shared, server, client, and desktop
npm test              # Execute server Vitest suite (workspace, profiles, triage, pipeline)
npm run desktop:build # Full build + esbuild bundle + electron-builder Windows executables
```

> **Note:** When modifying anything inside `shared/src/`, rebuild `@mao/shared` (`npm run build -w shared`) so `@mao/server` and `@mao/client` resolve updated `.d.ts` declarations cleanly.

---

## 4. Testing Strategy (`server/src/__tests__/`)

Tests run in-memory / temporary directories via Vitest (`npm test`):

- `triage.test.ts`: Verifies `classifyPrompt()` routing (`quick_ask`, `quick_edit` with diff review, `research_spec`, `full`, and manual overrides).
- `security.test.ts`: Verifies unauthenticated HTTP `401`, disallowed `Host`/`Origin` `403`, URL token rejection, dev bootstrap headers, and WebSocket `1008` / first-frame `auth` handshakes.
- `workspace.test.ts`: Verifies path-traversal/symlink guards, pre-staging validation (invalid action, duplicates), pre-apply drift conflicts (`409`), atomic replacement, partial-batch restart recovery, and conflict-safe Undo.
- `codexAndProfiles.test.ts`: Verifies direct no-shell Codex spawning, Windows `.cmd` shim resolution without `cmd.exe`, prompt/feedback delivery via `stdin`, `validateModelName`, `CODEX_HOME` isolation, process errors, and `AbortSignal` cancellation.
- `pipeline.test.ts`: End-to-end orchestration tests covering 5-stage `full` (`Revise -> Approve -> Undo`), `quick_edit` diff review, empty (`0`-file) and malformed (`400`) approvals, mid-batch failure recovery, `/api/missions`, and same-profile `paused_limit` resume.

---

## 5. Desktop Bundling & Windows Packaging (`desktop/`)

1. **`desktop/scripts/bundle.mjs`**:
   - Generates `desktop/assets/icon.png` and `desktop/assets/icon.ico` via `generate-icon.mjs`.
   - Bundles `desktop/src/main.ts` + `@mao/server` + Fastify/WebSocket/diff into a single CommonJS entrypoint (`desktop/dist/main.cjs`), avoiding monorepo workspace symlink issues inside Electron `.asar` archives. Built-in `electron` and `node:sqlite` remain external.
   - Compiles `desktop/src/preload.ts` to CommonJS (`desktop/dist/preload.cjs`) for sandboxed `BrowserWindow` preloads.
   - Copies `client/dist/` into `desktop/dist/client/`.
2. **`desktop/electron-builder.json`**:
   - Targets Windows `x64` **portable** (`Ciel-${version}-portable.exe`) and **NSIS installer** (`Ciel-Setup-${version}.exe`) inside `desktop/release/` (git-ignored).
   - Pins `"electronVersion": "45.4.1"` and sets `"npmRebuild": false` (since `node:sqlite` requires zero native C++ compilation).

---

## 6. Continuous Integration & Packaged E2E

`.github/workflows/ci.yml` defines two jobs:
1. **`build-and-test` (`ubuntu-latest`, Node 22):** runs `npm ci`, `npm run build`, `npm run typecheck`, and `npm test`.
2. **`windows-package-e2e` (`windows-latest`, Node 22):** runs `npm ci`, `npm run build`, `npm run typecheck`, `npm test`, `npm run pack -w desktop`, and `node desktop/scripts/verify-packaged.mjs` (launching packaged `Ciel.exe` against the controlled `desktop/scripts/codex-test-double.mjs` to verify startup, auth/WS rejection, no-shell Codex execution, diff review, approval, and Undo).
