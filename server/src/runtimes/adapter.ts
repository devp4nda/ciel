import type { AccountProfile, PipelineStageKey, ResolvedWorkflowMode } from '@mao/shared';
import type { ProposedEditInput } from '../tools/workspace.js';

export interface StageExecutionContext {
  missionId: string;
  prompt: string;
  workspacePath: string;
  stageKey: Exclude<PipelineStageKey, 'approval'>;
  resolvedMode: ResolvedWorkflowMode;
  profile: AccountProfile;
  webSearchEnabled: boolean;
  priorOutputs: Partial<Record<PipelineStageKey, string>>;
  revisionFeedback?: string;
  signal: AbortSignal;
  onChunk: (chunk: string) => void;
  onToolActivity: (toolLabel: string) => void;
}

export interface StageExecutionResult {
  outputText: string;
  proposedEdits?: ProposedEditInput[];
  rateLimited?: boolean;
  cooldownMinutes?: number;
}

export interface AgentRuntimeAdapter {
  readonly mode: 'codex' | 'mock';
  runStage(ctx: StageExecutionContext): Promise<StageExecutionResult>;
}
