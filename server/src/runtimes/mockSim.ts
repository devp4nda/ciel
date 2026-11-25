import { listWorkspaceTree, readWorkspaceFile } from '../tools/workspace.js';
import type { ProposedEditInput } from '../tools/workspace.js';
import type {
  AgentRuntimeAdapter,
  LeadTurnExecutionContext,
  LeadTurnExecutionResult,
  StageExecutionContext,
  StageExecutionResult,
} from './adapter.js';

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Mission cancelled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Mission cancelled.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28) || 'mission-output'
  );
}

export class MockSimulationAdapter implements AgentRuntimeAdapter {
  readonly mode = 'mock' as const;

  constructor(private stepDelayMs = 260) {}

  private async streamLines(
    lines: string[],
    ctx: { signal: AbortSignal; onChunk: (chunk: string) => void },
  ): Promise<string> {
    let out = '';
    for (const line of lines) {
      await sleep(this.stepDelayMs, ctx.signal);
      const piece = `${line}\n`;
      out += piece;
      ctx.onChunk(piece);
    }
    return out.trim();
  }

  async runLeadTurn(ctx: LeadTurnExecutionContext): Promise<LeadTurnExecutionResult> {
    ctx.onToolActivity('load_project_context_pack');
    const tree = listWorkspaceTree(ctx.workspacePath, 25);
    const shortGoal = ctx.prompt.trim().slice(0, 120);
    const priorMatch = ctx.projectContextBlock.match(/Recent Lead Conversation History[\s\S]*/);
    const hasPriorTurns = Boolean(priorMatch && priorMatch[0].includes('[User]:'));

    const output = await this.streamLines(
      [
        `### Ciel Lead Response (${ctx.profile.label})`,
        `I've reviewed your **Portable Project Context Pack** (${ctx.projectContextBlock.length} chars) and scanned **${tree.length}** entries in \`${ctx.workspacePath}\`.`,
        `- **Latest Request**: ${shortGoal}`,
        hasPriorTurns
          ? `- **Cross-Account Continuity**: Prior project decisions and conversation history were carried cleanly into **${ctx.profile.label}**.`
          : `- **Project Memory Active**: All decisions and follow-ups from this conversation are saved locally for future account switches.`,
        `- **Read-Only Guarantee**: No workspace files were modified. Switch to *Quick Edit* or *Full 5-Stage* whenever you want Ciel to draft file changes into the Diff Review Gate.`,
      ],
      ctx,
    );

    return { outputText: output };
  }

  async runStage(ctx: StageExecutionContext): Promise<StageExecutionResult> {
    const tree = listWorkspaceTree(ctx.workspacePath, 25);
    const shortGoal = ctx.prompt.trim().slice(0, 110);

    if (ctx.stageKey === 'reasoning') {
      const output = await this.streamLines(
        [
          `### Stage 1 · Reasoning Brief (${ctx.profile.label})`,
          `- **Mission Goal**: ${shortGoal}`,
          `- **Workspace Snapshot**: Detected ${tree.length} entries inside scoped root.`,
          `- **Core Constraints**: Keep Stages 1–4 read-only; isolate code edits behind Stage 5 Human Approval Gate.`,
          `- **Delegation Plan**: Hand off to Research Pod for ${ctx.webSearchEnabled ? 'live web references + local code scan' : 'local workspace inspection'}.`,
        ],
        ctx,
      );
      return { outputText: output };
    }

    if (ctx.stageKey === 'research') {
      ctx.onToolActivity('list_workspace_tree');
      await sleep(this.stepDelayMs, ctx.signal);
      if (ctx.webSearchEnabled) {
        ctx.onToolActivity('web_search');
        await sleep(this.stepDelayMs, ctx.signal);
      }

      const readme = tree.find((f) => /^readme\.md$/i.test(f));
      let readmeNote = 'No README.md detected; safe to generate fresh architecture notes.';
      if (readme) {
        ctx.onToolActivity(`read_file(${readme})`);
        const doc = readWorkspaceFile(ctx.workspacePath, readme, 1024);
        readmeNote = `Inspected ${readme} (${doc.content.length} chars read-only).`;
      }

      if (ctx.resolvedMode === 'quick_ask') {
        const output = await this.streamLines(
          [
            `### Quick Ask · Direct Answer (${ctx.profile.label})`,
            `- **Question**: ${shortGoal}`,
            `- **Workspace Inspection**: ${readmeNote}`,
            `- **Top Workspace Entries**: ${tree.slice(0, 6).join(', ') || '(empty workspace)'}`,
            ctx.webSearchEnabled
              ? `- **Web Context**: Checked external references alongside local read-only files.`
              : `- **Scope**: Answered strictly from local read-only files.`,
            `- **Status**: Direct 1-stage response complete (Stages 1, 3, 4, and 5 skipped to save quota).`,
          ],
          ctx,
        );
        return { outputText: output };
      }

      const output = await this.streamLines(
        [
          `### Stage 2 · Research Findings (${ctx.profile.label})`,
          `- **Local Read-Only Scan**: ${readmeNote}`,
          `- **Existing Entries Sample**: ${tree.slice(0, 5).join(', ') || '(empty workspace)'}`,
          ctx.webSearchEnabled
            ? `- **Web Search**: Enabled — verified current TypeScript ESM patterns and safe diff-first human approval workflows.`
            : `- **Web Search**: Disabled — relying purely on local workspace context.`,
          `- **Next Handoff**: Passing verified context to Writing & Planning subagent.`,
        ],
        ctx,
      );
      return { outputText: output };
    }

    if (ctx.stageKey === 'planning') {
      const slug = slugify(ctx.prompt);
      if (ctx.resolvedMode === 'research_spec') {
        const output = await this.streamLines(
          [
            `### Research & Plan · Standalone Report (${ctx.profile.label})`,
            `- **Topic**: ${shortGoal}`,
            `- **Workspace Findings**: Checked ${tree.length} entries inside scoped workspace.`,
            `- **Recommended Structure**:`,
            `  1. Clarify requirements & constraints.`,
            `  2. Organize deliverables cleanly under \`${slug}\`.`,
            `  3. Execute implementation separately if code changes are desired.`,
            `- **Note**: Read-only Research & Plan mode finished cleanly without touching files on disk.`,
          ],
          ctx,
        );
        return { outputText: output };
      }

      const output = await this.streamLines(
        [
          `### Stage 3 · Implementation & Writing Plan (${ctx.profile.label})`,
          `1. Create \`office-deliverables/${slug}-spec.md\` capturing the verified reasoning, research notes, and acceptance checklist.`,
          `2. Create \`office-deliverables/${slug}.ts\` implementing a clean, typed helper module for this mission.`,
          `3. Hold all file edits in the **Stage 5 Approval Gate** so you can inspect unified diffs before writing to disk.`,
        ],
        ctx,
      );
      return { outputText: output };
    }

    // Stage 4 / Quick Edit: Code Drafting
    const slug = slugify(ctx.prompt);
    if (ctx.resolvedMode === 'quick_edit') {
      ctx.onToolActivity('quick_edit_patch');
      const relPath = `office-deliverables/${slug}-quick-edit.ts`;
      const output = await this.streamLines(
        [
          `### Quick Edit · Diff Review Ready (${ctx.profile.label})`,
          `- **Target**: ${shortGoal}`,
          `- **Staged File**: \`${relPath}\` (skipped Stages 1–3; staged for per-file diff review)`,
          `- **Safety Net**: Zero bytes written until you approve; Undo backup recorded on write.`,
        ],
        ctx,
      );
      const quickCode = [
        `/**`,
        ` * Quick Edit applied by Ciel Studio (${ctx.profile.label})`,
        ` * Request: ${shortGoal}`,
        ` */`,
        `export const QUICK_EDIT_APPLIED = true;`,
        `export const QUICK_EDIT_MISSION = ${JSON.stringify(shortGoal)};`,
        ``,
      ].join('\n');

      return {
        outputText: output,
        proposedEdits: [
          {
            relativePath: relPath,
            action: 'create',
            proposedContent: quickCode,
            rationale: '1-stage Quick Edit deliverable staged for lightweight diff review.',
          },
        ],
      };
    }

    const revBanner = ctx.revisionFeedback
      ? `\n> Revision incorporated: ${ctx.revisionFeedback}\n`
      : '';

    ctx.onToolActivity('stage_unified_diff');
    const output = await this.streamLines(
      [
        `### Stage 4 · Code Drafting (${ctx.profile.label})`,
        ctx.revisionFeedback
          ? `- **Applying Reviewer Feedback**: "${ctx.revisionFeedback}"`
          : `- **Drafting Staged Deliverables**: Zero bytes written to disk yet.`,
        `- Staged \`office-deliverables/${slug}-spec.md\` (create)`,
        `- Staged \`office-deliverables/${slug}.ts\` (create)`,
        `- Forwarding staged unified diffs to **Stage 5 · Human Approval Gate**.`,
      ],
      ctx,
    );

    const specContent = [
      `# Mission Deliverable: ${shortGoal}`,
      revBanner.trim(),
      `## Pipeline Trace`,
      `- **Reasoning Pod**: Completed constraint breakdown`,
      `- **Research Pod**: ${ctx.webSearchEnabled ? 'Local scan + Web Search' : 'Local scan only'}`,
      `- **Planning Pod**: Structured file blueprint`,
      `- **Code Drafting Pod**: Staged for human approval`,
      ``,
      `## Acceptance Checklist`,
      `- [x] Staged diff inspected before disk write`,
      `- [x] Undo snapshot captured automatically on approve`,
      ``,
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    const codeContent = [
      `/**`,
      ` * Drafted by Multi-Agent Orchestration Office (${ctx.profile.label})`,
      ` * Mission: ${shortGoal}`,
      ctx.revisionFeedback ? ` * Revision note: ${ctx.revisionFeedback}` : ` * Status: Approved via Stage 5 Human Gate`,
      ` */`,
      `export interface MissionResult {`,
      `  mission: string;`,
      `  webSearchUsed: boolean;`,
      `  stagesCompleted: number;`,
      `  revised: boolean;`,
      `}`,
      ``,
      `export function getMissionSummary(): MissionResult {`,
      `  return {`,
      `    mission: ${JSON.stringify(shortGoal)},`,
      `    webSearchUsed: ${ctx.webSearchEnabled},`,
      `    stagesCompleted: 5,`,
      `    revised: ${Boolean(ctx.revisionFeedback)},`,
      `  };`,
      `}`,
      ``,
    ].join('\n');

    const proposedEdits: ProposedEditInput[] = [
      {
        relativePath: `office-deliverables/${slug}-spec.md`,
        action: 'create',
        proposedContent: specContent,
        rationale: 'Structured mission specification synthesized from Reasoning, Research, and Planning stages.',
      },
      {
        relativePath: `office-deliverables/${slug}.ts`,
        action: 'create',
        proposedContent: codeContent,
        rationale: ctx.revisionFeedback
          ? `Revised TypeScript deliverable addressing reviewer note: ${ctx.revisionFeedback}`
          : 'Typed starter module drafted in Stage 4 for human review.',
      },
    ];

    return { outputText: output, proposedEdits };
  }
}
