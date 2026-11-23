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

- `triage.test.ts`: Verifies `classifyPrompt()` routing (`quick_ask`, `quick_edit`, `research_spec`, `full`, and manual overrides).
- `workspace.test.ts`: Verifies path-traversal guards, unified diff generation, apply writes, and pre-apply Undo restoration.
- `codexAndProfiles.test.ts`: Verifies strict single-active profile enforcement, `CODEX_HOME` directory isolation, and Codex CLI JSONL/rate-limit parsing.
- `pipeline.test.ts`: End-to-end orchestration tests covering 5-stage `full` (`Revise -> Approve -> Undo`), `quick_ask`, `quick_edit` auto-apply + Undo, `research_spec`, `/api/missions` archive counters, and `paused_limit` standby switchover without re-running completed or skipped stages.

---

## 5. Desktop Bundling & Windows Packaging (`desktop/`)

1. **`desktop/scripts/bundle.mjs`**:
   - Generates `desktop/assets/icon.png` and `desktop/assets/icon.ico` via `generate-icon.mjs`.
   - Bundles `desktop/src/main.ts` + `@mao/server` + Fastify/WebSocket/diff into a single CommonJS entrypoint (`desktop/dist/main.cjs`), avoiding monorepo workspace symlink issues inside Electron `.asar` archives. Built-in `electron` and `node:sqlite` remain external.
   - Compiles `desktop/src/preload.ts` to CommonJS (`desktop/dist/preload.cjs`) for sandboxed `BrowserWindow` preloads.
   - Copies `client/dist/` into `desktop/dist/client/`.
2. **`desktop/electron-builder.json`**:
   - Targets Windows `x64` **portable** (`Ciel-${version}-portable.exe`) and **NSIS installer** (`Ciel-Setup-${version}.exe`) inside `desktop/release/` (git-ignored).
   - Pins `"electronVersion": "35.7.5"` and sets `"npmRebuild": false` (since `node:sqlite` requires zero native C++ compilation).

---

## 6. Continuous Integration

`.github/workflows/ci.yml` runs on pushes and pull requests to `main` (Node 22 on `ubuntu-latest`):
1. `npm ci`
2. `npm run build`
3. `npm run typecheck`
4. `npm test`
