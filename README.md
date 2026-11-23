# Ciel — 2.5D Isometric Multi-Agent Orchestrator Office

**Ciel** is a local-first **Windows Desktop Application (Electron `.exe`)** styled in a **Stardew Valley × Kairosoft (Isometric 2.5D)** 16-bit living studio aesthetic (defaulting to **Daytime Cozy Studio**, with 1-click **Day / Night / Sunset / Auto Clock** daylight cycling and optional muteable **16-bit Studio SFX `[S]`**).

Ciel uses **one active ChatGPT Plus account at a time** (via OpenAI's official `@openai/codex` CLI and isolated `CODEX_HOME` profiles) while keeping backup ChatGPT Plus accounts on **standby** — so if your active account hits its usage limit mid-mission, Ciel pauses cleanly preserving all completed stages and lets you **Switch Account & Resume** right where you left off.

## Ciel Smart Triage & Workflow Modes

By default, **Ciel Auto** inspects every prompt locally (instantaneously, using **zero** extra ChatGPT Plus quota) and routes it to the right pipeline size — or you can manually override the mode in the bottom dispatch bar or Reception Desk `[M]`:

- **`Auto (Ciel)`** *(default)* — Automatically picks the best mode below and shows a live route preview as you type.
- **`Quick Ask` *(1 stage)*** — Direct read-only answer in Research Lab (skips Reasoning, Planning, Code Drafting, and Approval Gate).
- **`Quick Edit` *(1 stage · direct)*** — Routes directly to Engineering Bay and auto-applies small edits to your scoped workspace without pausing at the Approval Gate, while automatically capturing a **1-click Undo Apply** backup snapshot.
- **`Research & Plan` *(2 stages)*** — Runs Research Lab + Strategy Planning to deliver a standalone specification or report without touching disk.
- **`Full 5-Stage`** — Full Reasoning → Research → Writing/Plan → Code Drafting → Human Approval Gate review with per-file diffs and revision loops.

## Windows Executables (`desktop/release/` or GitHub Releases)

Prebuilt Windows binaries are attached to the **`v0.1.0`** GitHub Release (not tracked in Git history), or built locally into `desktop/release/` via `npm run desktop:build`:

- **Standalone Portable `.exe`** (double-click to run, no install needed):
  `desktop/release/Ciel-0.1.0-portable.exe`
- **Windows Installer (`.exe`)**:
  `desktop/release/Ciel-Setup-0.1.0.exe`

Persistent app data (SQLite DB, isolated `CODEX_HOME` profiles, and default sandbox workspace) is saved locally under `%APPDATA%\Ciel\data`.

## Developer Documentation

- **[Architecture Guide](docs/ARCHITECTURE.md)** — Monorepo layout, Ciel Smart Triage rules, single-active ChatGPT Plus switching, SQLite/WebSocket APIs, and the 2.5D isometric engine.
- **[Development Guide](docs/DEVELOPMENT.md)** — Local setup, npm scripts, Vitest suite, `esbuild` desktop bundling, Windows packaging, and GitHub Actions CI.

## Living 6-Room Studio & Crew

The studio floorplan is split into **6 distinct enclosed rooms** connected by hallways and real doorways (`Strategy Studio`, `Research Lab`, `Server & Tools Room`, `Reception & Vault Lobby`, `Engineering Bay`, and `Rec Room & Cafe`):

- **Ciel** *(Studio Overseer & Office Manager)* — patrols every room to check in on the team, announces incoming triage routes, and coordinates operations from Reception.
- **Mina** *(Lead Strategist)* & **Leo** *(Systems Planner)* — Strategy Studio (Stages 1 & 3).
- **Sora** *(Lead Researcher)* & **Toby** *(Web Scout)* — Research Lab (Stage 2 / Quick Ask).
- **Kai** *(Lead Engineer)* & **Nora** *(Code & QA Crafter)* — Engineering Bay (Stage 4 / Quick Edit).

Between mission stages, coworkers roam naturally across rooms through doorways, exchange dialogue bubbles, brew espresso, play rallies on the **Ping-Pong Table**, play the **16-bit Arcade Cabinet**, relax on the lounge sofa, and pet **Mochi** the office cat — then only workers needed for the active workflow stages return to their desks.

## Interactive Studio Stations, Toys & Shortcuts

- **Click any Coworker (or the Ciel header pill)** — Open their **Worker Persona Card** with 16-bit portrait, mood/energy bars, **Follow Cam** toggle, and quick commands (**Coffee Break**, **Ping-Pong**, **Call to Desk**).
- **Click Mochi the Office Cat (Rec Room)** — Pet Mochi for `♥ PURR` sparkles, purr sound, and pet counter.
- **Rec Room Trophy Shelf** — Progressive studio trophies unlock as you complete missions (Golden Mug → Sakura Bonsai → Starlight Award → Ciel Crown).
- **Active Account Switcher `[A]`** — Manage your single Active ChatGPT Plus account + Standby backups (`codex login`, Verify, Disconnect, **Set Active**, or **Switch & Resume** on usage limit).
- **Reception Desk `[M]`** — Mission Brief, Workflow Mode selector + live Triage preview, native Windows **Browse…** local workspace picker, `Demo` / `Live ChatGPT Plus` toggle, Pause/Stop, and Dispatch.
- **Mission History Archive & Trophies `[H]`** *(Lobby Filing Cabinet)* — Browse past missions, mode badges, inspect stage transcripts, and track Trophy Shelf unlocks.
- **3 Specialist Rooms `[1]` `[2]` `[3]`** — Strategy Studio `[1]`, Research Lab `[2]`, Engineering Bay `[3]`.
- **War Room Corkboard `[W]`** — Stage pipeline overview, triage rationale, live transcripts, and auto-applied Quick Edit diffs.
- **Tools & Web Server Rack `[T]`** — Toggle Stage 2 Web Search & inspect read-only workspace files.
- **Feed Kiosk `[F]`** — Chronological activity log.
- **Approval Gate Vault `[G]`** — Review unified diffs, **Approve & Write**, **Request Revision**, or **Undo Last Apply**.
- **Toggle 16-bit SFX `[S]`** · **Reset Camera `[R]`** · **Close Drawer / Stop Follow `[Esc]`**

## Scripts

```powershell
npm run build           # Compile shared, server, and client
npm run desktop:build   # Bundle & package Ciel Windows portable .exe + NSIS installer
npm run dev             # Browser dev mode (UI on 127.0.0.1:5177, API on 127.0.0.1:4177)
npm test                # Run Vitest unit & integration tests
npm run typecheck       # Strict TypeScript checks across all 4 workspaces
```
