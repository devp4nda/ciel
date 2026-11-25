# Ciel — 2.5D Isometric Multi-Agent Orchestrator Office

**Ciel** is a local-first **Windows Desktop Application (Electron `.exe`)** styled in a **Stardew Valley × Kairosoft (Isometric 2.5D)** 16-bit living studio aesthetic (defaulting to **Daytime Cozy Studio**, with 1-click **Day / Night / Sunset / Auto Clock** daylight cycling and optional muteable **16-bit Studio SFX `[S]`**).

Ciel is a local-first **Project Context + Account-Switchable Lead Delegation Hub** packaged as a **Windows Desktop Application (Electron `.exe`)** in a **Stardew Valley × Kairosoft (Isometric 2.5D)** 16-bit living studio aesthetic.

Ciel uses **one active ChatGPT Plus profile at a time** (via OpenAI's official `@openai/codex` CLI launched directly without a shell and isolated `CODEX_HOME` profiles) while storing every project's **Portable Context Pack** (Summary, Key Decisions, Active Goals, Delegated Task Digests, and Lead Chat history) locally in SQLite so switching accounts preserves project continuity.

## Project Lead Desk `[C]` & Smart Triage

- **Ciel Project Lead Desk `[C]`** *(Studio | Split | Focus layout)* — Create named **Projects** bound to local folders, talk directly with Ciel, inspect/edit the **Portable Context Pack** carried across account switches, or delegate tasks into the 2.5D studio rooms.
- **`Auto (Ciel)`** *(default)* — Automatically picks direct chat or the right pipeline below and shows a live route preview as you type.
- **`Direct Chat`** — Continuous conversational turns with Ciel using your Project Context Pack (read-only).
- **`Quick Ask` *(1 stage)*** — Direct read-only answer in Research Lab (skips Reasoning, Planning, Code Drafting, and Diff Review).
- **`Quick Edit` *(1 stage + diff review)*** — Routes directly to Engineering Bay, then pauses for lightweight per-file diff review (`Approve & Write`, `Request Revision`, or `Discard All (0)`) before writing atomically with conflict-checked Undo backup.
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

- **[Product Vision & Roadmap](docs/VISION.md)** — Pivoted "Project Context + Account-Switchable Lead Delegation Hub" roadmap across Milestones 1–3.
- **[Architecture Guide](docs/ARCHITECTURE.md)** — Monorepo layout, Ciel Smart Triage rules, SQLite/WebSocket APIs, atomic file batching, and the 2.5D isometric engine.
- **[Security & Audit Guide](docs/SECURITY.md)** — No-shell Codex launcher + `stdin` prompts, loopback Bearer/WS auth, fail-closed approvals, Undo conflict checks, `npm audit`, and packaged CI verification.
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
- **Active Profile Switcher `[A]`** — Manage saved ChatGPT Plus profiles (`codex login`, Verify, Disconnect, **Set Active**, or **Resume Mission** on the same profile after usage-limit reset).
- **Reception Desk `[M]`** — Mission Brief, Workflow Mode selector + live Triage preview, native Windows **Browse…** local workspace picker, `Demo` / `Live ChatGPT Plus` toggle, Pause/Stop, and Dispatch.
- **Mission History Archive & Trophies `[H]`** *(Lobby Filing Cabinet)* — Browse past missions, mode badges, inspect stage transcripts, and track Trophy Shelf unlocks.
- **3 Specialist Rooms `[1]` `[2]` `[3]`** — Strategy Studio `[1]`, Research Lab `[2]`, Engineering Bay `[3]`.
- **War Room Corkboard `[W]`** — Stage pipeline overview, triage rationale, live transcripts, and Quick Edit staged diffs.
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
