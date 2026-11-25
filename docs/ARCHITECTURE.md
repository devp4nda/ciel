# Ciel Architecture Guide

**Ciel** is a local-first Windows desktop **Multi-Agent Orchestrator Studio** styled as a living **2.5D isometric 16-bit office** (*Stardew Valley × Kairosoft* aesthetic). Every orchestration control — mission intake, local folder binding, smart triage, live agent streaming, ChatGPT Plus account switchover, web tools, activity logs, and file diff review — is embodied inside an interactive 6-room studio overseen by **Ciel**.

---

## 1. Monorepo Layout

| Workspace | Package Name | Responsibility |
| --- | --- | --- |
| `shared/` | `@mao/shared` | Shared TypeScript contracts, department definitions, and deterministic prompt triage (`classifyPrompt`) |
| `server/` | `@mao/server` | Fastify REST API, WebSocket event bus, built-in `node:sqlite` store, pipeline orchestrator, and runtime adapters |
| `client/` | `@mao/client` | React 19 + Vite + Tailwind CSS v4 HUD, 2.5D isometric canvas engine, A* worker simulation, and WebAudio SFX |
| `desktop/` | `@mao/desktop` | Electron 45 desktop shell, `esbuild` bundle pipeline, pixel-art icon generator, and Windows `.exe` packaging |

---

## 2. Tech Stack Summary

- **Language & Tooling:** TypeScript 5.8 (strict ESM), npm workspaces, Vitest 5, `tsx`, `concurrently`.
- **Frontend & Game Canvas (`client/`):** React 19, Vite 6, Tailwind CSS v4, Lucide React icons, custom HTML5 Canvas 2D sprite atlas + isometric renderer (zero game-engine dependencies), custom Web Audio API 16-bit sound synthesizer.
- **Backend & Persistence (`server/`):** Fastify 5, `@fastify/cors`, `@fastify/websocket`, built-in Node.js `node:sqlite` (`DatabaseSync`), `diff` (`jsdiff` v9) for unified diffs and atomic backup/undo.
- **AI Agent Runtime (`server/src/runtimes/`):** Official OpenAI `@openai/codex` CLI (`CodexCliAdapter`) launched directly without shell interpretation with prompts streamed via `stdin`, isolated per-profile `CODEX_HOME` directories, plus offline `MockSimulationAdapter` (`Demo Simulation` mode).
- **Desktop Packaging (`desktop/`):** Electron 45.4.1 (sandboxed BrowserWindow with `contextIsolation`), `esbuild` CJS bundler (`main.cjs`, `preload.cjs`), `electron-builder` (Portable `.exe` + NSIS installer).

---

## 3. Ciel Smart Triage & Pipeline Orchestration

### Workflow Routing (`shared/src/triage.ts`)

Instead of forcing every prompt through all 5 stages or spending an extra API call to classify intent, `classifyPrompt(prompt, workflowMode)` classifies prompts deterministically on both client (live route preview) and server (`PipelineOrchestrator.startMission`):

```mermaid
flowchart LR
  Input["Mission Prompt + Mode"] --> ModeCheck{"Mode = auto?"}
  ModeCheck -- "Manual override" --> Explicit["Run selected workflow mode"]
  ModeCheck -- "auto" --> Triage["classifyPrompt() (0 quota)"]
  Triage -->|"Question / explanation"| Ask["Quick Ask (1 stage: research -> completed)"]
  Triage -->|"Small localized edit"| Edit["Quick Edit (1 stage: code_draft -> lightweight diff review)"]
  Triage -->|"Research / architecture spec"| Spec["Research & Plan (2 stages: research -> planning -> completed)"]
  Triage -->|"Multi-file build / destructive / complex"| Full["Full 5-Stage (reasoning -> research -> planning -> code_draft -> Stage 5 Gate)"]
```

| Mode | Active Stages | Approval Gate | Workspace Write Behavior |
| --- | --- | --- | --- |
| `quick_ask` | `research` *(1)* | Skipped | Read-only answer (`completed`) |
| `quick_edit` | `code_draft`, `approval` *(1 + review)* | Required | Pauses for lightweight per-file diff review (`Approve & Write`, `Request Revision`, or explicit `0`-file discard) before atomic writes with Undo backup |
| `research_spec` | `research`, `planning` *(2)* | Skipped | Standalone read-only Markdown plan/report (`completed`) |
| `full` | `reasoning`, `research`, `planning`, `code_draft`, `approval` *(5)* | Required | Holds all proposed changes in `staged_changes` until explicit human **Approve & Write** or **Request Revision** |

Safety rule in `auto` mode: destructive verbs (`delete`, `remove`, `drop`, `refactor`, etc.), multi-file feature builds, prompts over `280` characters, and ambiguous requests default conservatively to **`full`** so they pass through the Stage 5 Approval Gate.

---

## 4. Single-Active ChatGPT Plus Profile & Limit Resume

Configured in `server/src/profiles/manager.ts` and `server/src/orchestrator/pipeline.ts`:

1. **Strictly One Active Profile:** Database constraints (`ensureSingleActiveProfile()` / `setActiveProfile()`) ensure only one profile has `isActive = true` at a time.
2. **Isolated `CODEX_HOME`:** Each account profile (`plus-1`, `plus-2`, `plus-3`) stores its own isolated Codex CLI state inside `<dataDir>/profiles/<profileId>`.
3. **Graceful Limit Pause & Same-Profile Resume:**
   - If `CodexCliAdapter` detects rate/usage-limit output (`rateLimited: true`), completed stages remain persisted in SQLite, the active profile moves to `cooldown`, and the mission pauses as `paused_limit`.
   - Once the cooldown window resets on that same profile, `POST /api/missions/:id/resume-after-limit` resumes cleanly from the interrupted stage while excluding completed and skipped stages. Manual profile switching remains available independently via `POST /api/profiles/:id/activate`.

---

## 5. SQLite Schema, REST Endpoints & WebSocket Bus

### SQLite Tables (`server/src/db/store.ts`)
- `profiles`: `CODEX_HOME` paths, auth state, active flag (`is_active`), cooldown metadata.
- `projects`: named project workspaces bound to local folders (`workspace_path`), editable project summaries, pinned key decisions (`decisions_json`), and active goals (`active_goals_json`).
- `project_messages`: persistent Lead Chat conversation per project tagged with `profile_id` / `profile_label` and linked `mission_id`.
- `missions`: mission brief, optional `project_id`, target workspace path, `runtime_mode`, `workflow_mode`, `resolved_mode`, `triage_reason`, `status`, `current_stage`, JSON stage/subagent arrays, and `has_undo_backup`.
- `staged_changes`: unified diffs, pre-write SHA-256 fingerprints (`original_existed`, `original_sha256`), and per-change status (`pending`, `applied`, `rejected`, `reverted`).
- `write_batches` & `file_backups`: durable pre-write batch recovery state (`batch_id`, `apply_state`, pre/post SHA-256 hashes) powering crash recovery and conflict-safe Undo (`undoLastApply()`).
- `feed_entries`: chronological studio activity stream.

### Key API Surface (`server/src/app.ts`)
All `/api/*` endpoints require a short-lived Bearer token (`Authorization: Bearer <token>`), loopback `Host`, and strict `Origin` validation:
- `GET /api/health` · `GET /api/snapshot` · `POST /api/session/refresh`
- `POST /api/workspace/validate` · `GET /api/workspace/tree`
- `GET|POST /api/projects` · `GET|PATCH|DELETE /api/projects/:id` · `PATCH /api/projects/:id/context` · `POST /api/projects/:id/{messages,cancel}`
- `GET|POST /api/profiles` · `PATCH /api/profiles/:id` · `POST /api/profiles/:id/{activate,login,refresh,disconnect}`
- `GET|POST /api/missions` · `GET /api/missions/:id` · `POST /api/missions/{pause,resume,cancel}`
- `POST /api/missions/:id/{resume-after-limit,approval,undo}`
- `WS /ws`: requires strict `Host`/`Origin` check and first-frame `{ type: "auth", token }` handshake before streaming `auth.ok`, `snapshot`, `profiles.updated`, `project.updated`, `project.deleted`, `project.message`, `project.stream`, `mission.updated`, `agent.stream`, `office.packet`, and `feed.entry` events.

---

## 6. Living 2.5D Isometric Studio Engine (`client/src/office/`)

- **Sprite Atlas (`pixelArt.ts`):** Procedurally bakes 16-bit pixel-art sprites across 3 lighting passes (`day`, `sunset`, `night`), interactive furniture (Reception, Corkboard, Vault, Filing Cabinet, Server Racks, Ping-Pong Table, 16-bit Arcade Cabinet, Mochi the Office Cat, progressive 4-tier Trophy Shelf), and Ciel's Overseer crown/star accents.
- **Isometric Floorplan (`isometric.ts`):** `16 × 15` 6-room map aligned 1:1 with navigation walls/doorways (`Strategy Studio`, `Research Lab`, `Server & Tools Room`, `Reception & Vault Lobby`, `Engineering Bay`, `Rec Room & Cafe`), hit testing (`worker`, `cat`, `station`), and animated data packet arcs.
- **Autonomous Simulation (`simulation.ts` & `personas.ts`):** Edge-based doorway collision (`canStepBetween`) + A* pathfinding (`findRoomPath`) move Ciel (Studio Overseer) and 6 named workers naturally across rooms, drive coworker banter and ping-pong rallies, support Click-to-Follow Camera and direct commands (`coffee`, `ping_pong`, `desk`), and pull only active-stage workers to their desks during missions.
- **Cozy 16-bit Audio (`sound.ts`):** Muteable WebAudio square/triangle synth cues (persisted under `ciel-sfx-muted`).

---

## 7. Security & Workspace Isolation

For full details and audit notes, see [SECURITY.md](SECURITY.md):
- **Direct No-Shell Codex Launch (`codexLauncher.ts`):** Resolves trusted Codex executables with `shell: false`, validates model IDs/`CODEX_HOME`, and passes prompts cleanly via `stdin`.
- **Authenticated Loopback API & WS (`security/auth.ts`):** Issues session tokens over origin-checked Electron IPC (`office:get-session-token`); keeps tokens strictly in memory.
- **Atomic & Conflict-Safe File Writes (`workspace.ts`):** Pre-stage validation, pre-apply SHA-256 drift detection (`409`), durable SQLite `write_batches`, atomic temp-file writes, and conflict-safe Undo.
