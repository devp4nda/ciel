# Ciel Product Vision & Roadmap

**Repository:** `https://github.com/devp4nda/ciel`  
**App Directory:** `C:\Users\USER\.gemini\antigravity\scratch\multi-agent-office`

## Core Mission

**Ciel** is a local-first **Project Context + Account-Switchable Lead Delegation Hub** packaged as a Windows Electron desktop app with a cozy 2.5D *Stardew Valley × Kairosoft* isometric AI studio.

Ciel is built around two foundational pillars:

1. **Account-Agnostic Portable Project Context**
   - Each workspace is organized into a named **Project** backed by local SQLite persistence.
   - Ciel maintains a live, editable **Project Context Pack** (Project Summary, Pinned Key Decisions, Active Goals, Recent Task/Mission Digests, and ongoing Lead Chat history).
   - Because context lives locally inside Ciel rather than inside any single AI account's cloud thread history, switching between saved subscription profiles (such as ChatGPT Plus #1 → #2 → #3) seamlessly carries your project memory into the newly active account.

2. **Continuous Lead Agent & Specialist Room Delegation**
   - **Ciel (Studio Overseer)** serves as your continuous project lead at Reception, preserving continuity across multi-turn discussions and delegating tasks to specialist rooms:
     - **Strategy Studio (`dept-strategy`)** — Reasoning & Writing/Planning
     - **Research Lab (`dept-research`)** — Local Read-Only Inspection & Web Research
     - **Engineering Bay (`dept-engineering`)** — Staged Code Drafting
   - All AI executions remain strictly read-only (`--sandbox read-only`, no shell execution, prompt piped over `stdin`), and every workspace file write is gated behind explicit per-file Diff Review, SHA-256 drift verification, atomic replacement, and conflict-safe Undo recovery.

---

## Roadmap

### Milestone 1 — Project Workspaces, Portable Context Pack & Continuous Ciel Lead Desk
- Named **Projects** in SQLite bound to local workspace directories.
- Deterministic, bounded **Project Context Pack** builder injected automatically into both direct Lead Chat turns and delegated room stages across account switches.
- Dockable **Project Lead Desk (`Studio | Split | Focus`, `[C]`)** with Lead Chat, Context Pack editor/preview, XSS-safe Markdown rendering, and per-message active account badges.

### Milestone 2 — True AI Lead Delegation & Dynamic Task Breakdown
- Upgrade routing from heuristic rules to **Ciel AI Lead Planning**: dynamically decide whether to answer directly, ask clarifying questions, or split work into ordered multi-room sub-tasks.
- Per-project **Delegated Task Queue** displaying sub-tasks moving across studio rooms and merging findings back into the Project Context Pack.

### Milestone 3 — Auto Context Compaction, Switch Handoff UX & Additional Local CLIs
- One-click and automatic **Project Context Compaction** to keep long-running projects concise and within prompt budgets.
- Explicit **Account Handoff Preview** when switching profiles mid-project.
- Pluggable adapter extensions for additional subscription CLIs (`Claude Code`, `Gemini CLI`) alongside ChatGPT Plus (`@openai/codex`).
