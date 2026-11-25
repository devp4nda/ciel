import type {
  PipelineStageKey,
  ProjectLeadMode,
  ResolvedWorkflowMode,
  TriageDecision,
  WorkflowMode,
} from './types.js';

export interface WorkflowModeMeta {
  mode: ResolvedWorkflowMode;
  label: string;
  shortLabel: string;
  stageCountLabel: string;
  description: string;
  activeStages: Array<Exclude<PipelineStageKey, 'approval'>>;
  requiresApproval: boolean;
  autoApplyEdits: boolean;
}

export const WORKFLOW_MODE_META: Record<ResolvedWorkflowMode, WorkflowModeMeta> = {
  quick_ask: {
    mode: 'quick_ask',
    label: 'Quick Ask',
    shortLabel: 'Ask',
    stageCountLabel: '1 stage',
    description: 'Direct read-only answer via Research Lab. Skips planning, code edits, and Approval Gate.',
    activeStages: ['research'],
    requiresApproval: false,
    autoApplyEdits: false,
  },
  quick_edit: {
    mode: 'quick_edit',
    label: 'Quick Edit',
    shortLabel: 'Edit',
    stageCountLabel: '1 stage + diff review',
    description:
      'Routes directly to Engineering Bay, then opens lightweight per-file diff review before writing to disk.',
    activeStages: ['code_draft'],
    requiresApproval: true,
    autoApplyEdits: false,
  },
  research_spec: {
    mode: 'research_spec',
    label: 'Research & Plan',
    shortLabel: 'Plan',
    stageCountLabel: '2 stages',
    description: 'Runs Research Lab + Strategy Planning for standalone docs/specs without modifying files.',
    activeStages: ['research', 'planning'],
    requiresApproval: false,
    autoApplyEdits: false,
  },
  full: {
    mode: 'full',
    label: 'Full 5-Stage',
    shortLabel: 'Full',
    stageCountLabel: '5 stages',
    description: 'Full Reasoning -> Research -> Plan -> Code Drafting -> Human Approval Gate workflow.',
    activeStages: ['reasoning', 'research', 'planning', 'code_draft'],
    requiresApproval: true,
    autoApplyEdits: false,
  },
};

const DESTRUCTIVE_CUE = /\b(delete|remove|drop|wipe|destroy|purge|truncate|erase|migrate|refactor|rewrite)\b/i;
const MULTI_BUILD_CUE =
  /\b(build|implement|architect|scaffold|create\s+(a\s+)?(new\s+)?(app|module|feature|service|system|component|pipeline)|end-to-end|full[- ]stack|draft\s+the\s+implementation)\b/i;
const QUESTION_CUE =
  /(\?\s*$|^(what|why|how|where|when|who|which|is|are|can|could|does|do|should|explain|summarize|describe|tell me|show me|list|walk me through)\b)/i;
const EDIT_ACTION_CUE =
  /\b(fix|typo|rename|tweak|update|change|replace|adjust|edit|patch|add\s+a?\s*(comment|log|line|import|export|prop|button|label|field))\b/i;
const RESEARCH_PLAN_CUE =
  /\b(research|investigate|compare|comparison|benchmark|plan|spec|specification|design\s+doc|roadmap|proposal|architecture|audit|analyze|analyse)\b/i;
const SINGLE_FILE_CUE = /\b[\w./-]+\.(ts|tsx|js|jsx|mjs|cjs|json|md|css|html|py|go|rs|yml|yaml|txt)\b/i;

function makeDecision(
  requestedMode: WorkflowMode,
  resolvedMode: ResolvedWorkflowMode,
  reason: string,
): TriageDecision {
  const meta = WORKFLOW_MODE_META[resolvedMode];
  return {
    requestedMode,
    resolvedMode,
    activeStages: [...meta.activeStages],
    requiresApproval: meta.requiresApproval,
    autoApplyEdits: meta.autoApplyEdits,
    reason,
  };
}

export function classifyPrompt(prompt: string, requestedMode: WorkflowMode = 'auto'): TriageDecision {
  if (requestedMode !== 'auto') {
    const meta = WORKFLOW_MODE_META[requestedMode];
    return makeDecision(requestedMode, requestedMode, `Manually selected ${meta.label}.`);
  }

  const trimmed = prompt.trim();
  if (!trimmed) {
    return makeDecision('auto', 'full', 'Empty brief defaults to Full 5-Stage pipeline with Approval Gate.');
  }

  const hasDestructive = DESTRUCTIVE_CUE.test(trimmed);
  const hasMultiBuild = MULTI_BUILD_CUE.test(trimmed);
  const hasQuestion = QUESTION_CUE.test(trimmed);
  const hasEdit = EDIT_ACTION_CUE.test(trimmed);
  const hasResearchPlan = RESEARCH_PLAN_CUE.test(trimmed);
  const hasSingleFile = SINGLE_FILE_CUE.test(trimmed);

  // 1. Destructive actions or complex multi-stage builds -> Full 5-Stage with Approval Gate
  if (hasDestructive || hasMultiBuild || trimmed.length > 280) {
    return makeDecision(
      'auto',
      'full',
      'Destructive, multi-file, or complex build detected — routing through Full 5-Stage pipeline with Stage 5 Approval Gate.',
    );
  }

  // 2. Research, spec, or planning without direct code edits -> Research & Plan (2 stages)
  if (hasResearchPlan && !hasEdit) {
    return makeDecision(
      'auto',
      'research_spec',
      'Research/planning request with no direct code edits — routing to Research Lab + Strategy Plan (2 stages).',
    );
  }

  // 3. Direct questions or explanations without edits -> Quick Ask (1 stage)
  if (hasQuestion && !hasEdit) {
    return makeDecision(
      'auto',
      'quick_ask',
      'Direct question/explanation detected — routing straight to Research Lab (1 read-only stage).',
    );
  }

  // 4. Small, localized edits -> Quick Edit (1 stage + lightweight diff review)
  if (hasEdit && (trimmed.length <= 180 || hasSingleFile)) {
    return makeDecision(
      'auto',
      'quick_edit',
      'Small localized edit detected — routing directly to Engineering Bay for lightweight diff review.',
    );
  }

  // 5. General or ambiguous briefs safely fall back to Full 5-Stage with Approval Gate
  return makeDecision(
    'auto',
    'full',
    'General or ambiguous brief — using Full 5-Stage pipeline with Approval Gate for safety.',
  );
}

export type LeadRouteDecision =
  | { action: 'direct_chat'; reason: string }
  | { action: 'delegate'; workflowMode: ResolvedWorkflowMode; reason: string };

export function classifyLeadMessage(
  content: string,
  leadMode: ProjectLeadMode = 'auto',
): LeadRouteDecision {
  if (leadMode === 'direct_chat') {
    return {
      action: 'direct_chat',
      reason: 'Direct conversation with Ciel (Lead Agent) using Project Context Pack.',
    };
  }

  if (
    leadMode === 'quick_ask' ||
    leadMode === 'quick_edit' ||
    leadMode === 'research_spec' ||
    leadMode === 'full'
  ) {
    const meta = WORKFLOW_MODE_META[leadMode];
    return {
      action: 'delegate',
      workflowMode: leadMode,
      reason: `Manually routed via Lead Desk as ${meta.label} (${meta.stageCountLabel}).`,
    };
  }

  const decision = classifyPrompt(content, 'auto');
  if (decision.resolvedMode === 'quick_ask') {
    return {
      action: 'direct_chat',
      reason: 'Conversational question — Ciel will answer directly using your Project Context Pack.',
    };
  }

  return {
    action: 'delegate',
    workflowMode: decision.resolvedMode,
    reason: decision.reason,
  };
}
