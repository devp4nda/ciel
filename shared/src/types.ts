export type RuntimeMode = 'codex' | 'mock';

export type WorkflowMode = 'auto' | 'quick_ask' | 'quick_edit' | 'research_spec' | 'full';
export type ResolvedWorkflowMode = Exclude<WorkflowMode, 'auto'>;

export interface ProjectContextPack {
  summary: string;
  decisions: string[];
  activeGoals: string[];
}

export interface Project {
  id: string;
  name: string;
  workspacePath: string;
  context: ProjectContextPack;
  createdAt: string;
  updatedAt: string;
}

export type ProjectMessageRole = 'user' | 'lead' | 'system';
export type ProjectMessageStatus = 'streaming' | 'completed' | 'cancelled' | 'error';
export type ProjectLeadMode = 'auto' | 'direct_chat' | 'quick_ask' | 'quick_edit' | 'research_spec' | 'full';

export interface ProjectMessage {
  id: string;
  projectId: string;
  role: ProjectMessageRole;
  content: string;
  profileId: string | null;
  profileLabel: string | null;
  missionId: string | null;
  status: ProjectMessageStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TriageDecision {
  requestedMode: WorkflowMode;
  resolvedMode: ResolvedWorkflowMode;
  activeStages: Array<Exclude<PipelineStageKey, 'approval'>>;
  requiresApproval: boolean;
  autoApplyEdits: boolean;
  reason: string;
}

export type PipelineStageKey =
  | 'reasoning'
  | 'research'
  | 'planning'
  | 'code_draft'
  | 'approval';

export type StageStatus =
  | 'pending'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'skipped';

export type ProfileAuthStatus =
  | 'unauthenticated'
  | 'logging_in'
  | 'authenticated'
  | 'cooldown'
  | 'error';

export type PodColorSlot = 'blue' | 'emerald' | 'amber';

export type DepartmentId = 'dept-strategy' | 'dept-research' | 'dept-engineering';

export interface DepartmentInfo {
  id: DepartmentId;
  slotIndex: number;
  name: string;
  shortLabel: string;
  description: string;
  colorSlot: PodColorSlot;
  stages: PipelineStageKey[];
}

export const DEPARTMENTS: DepartmentInfo[] = [
  {
    id: 'dept-strategy',
    slotIndex: 0,
    name: 'Strategy Studio',
    shortLabel: 'STRATEGY',
    description: 'Breaks down requirements (Stage 1 Reasoning) and drafts implementation specs (Stage 3 Planning).',
    colorSlot: 'blue',
    stages: ['reasoning', 'planning'],
  },
  {
    id: 'dept-research',
    slotIndex: 1,
    name: 'Research Lab',
    shortLabel: 'RESEARCH',
    description: 'Scans local workspace files read-only and runs optional live Web Search (Stage 2 Research).',
    colorSlot: 'emerald',
    stages: ['research'],
  },
  {
    id: 'dept-engineering',
    slotIndex: 2,
    name: 'Engineering Bay',
    shortLabel: 'ENGINEERING',
    description: 'Drafts code changes into an isolated diff staging buffer before Stage 5 approval (Stage 4 Code Draft).',
    colorSlot: 'amber',
    stages: ['code_draft'],
  },
];

export interface AccountProfile {
  id: string;
  slotIndex: number; // 0, 1, 2 (1 active + standby backups)
  label: string;
  department: string;
  assignedStages: PipelineStageKey[];
  codexHomeDir: string;
  authStatus: ProfileAuthStatus;
  accountHint: string | null;
  model: string;
  colorSlot: PodColorSlot;
  isActive: boolean;
  usageWindowPercentLeft: number;
  cooldownUntil: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export type SubagentState =
  | 'walking'
  | 'working'
  | 'tool_call'
  | 'waiting_approval'
  | 'paused'
  | 'completed'
  | 'failed';

export interface SubagentInstance {
  id: string;
  missionId: string;
  profileId: string;
  departmentId: DepartmentId;
  stageKey: PipelineStageKey;
  role: string;
  deskIndex: number; // 0 or 1 inside the department room
  state: SubagentState;
  summary: string;
  streamedOutput: string;
  tokensEstimated: number;
  startedAt: string;
  completedAt: string | null;
}

export interface StageRun {
  stageKey: PipelineStageKey;
  label: string;
  departmentId: DepartmentId | null;
  assignedProfileId: string | null;
  status: StageStatus;
  output: string;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
}

export type StagedChangeAction = 'create' | 'modify' | 'delete';

export type StagedChangeStatus = 'pending' | 'approved' | 'rejected' | 'applied' | 'reverted';

export interface StagedFileChange {
  id: string;
  missionId: string;
  relativePath: string;
  action: StagedChangeAction;
  originalExisted: boolean;
  originalContent: string | null;
  originalSha256: string | null;
  proposedContent: string | null;
  unifiedDiff: string;
  rationale: string;
  status: StagedChangeStatus;
}

export interface UndoConflict {
  relativePath: string;
  reason: string;
}

export type MissionStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'paused_limit'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface Mission {
  id: string;
  projectId?: string | null;
  title: string;
  prompt: string;
  workspacePath: string;
  runtimeMode: RuntimeMode;
  workflowMode: WorkflowMode;
  resolvedMode: ResolvedWorkflowMode;
  triageReason: string | null;
  webSearchEnabled: boolean;
  status: MissionStatus;
  currentStage: PipelineStageKey;
  activeAccountId: string | null;
  limitNotice: string | null;
  revisionCount: number;
  stages: StageRun[];
  subagents: SubagentInstance[];
  stagedChanges: StagedFileChange[];
  hasUndoBackup: boolean;
  createdAt: string;
  updatedAt: string;
}

export type PacketKind = 'mission' | 'delegate' | 'handoff' | 'tool' | 'approval' | 'return';

export interface OfficePacketEvent {
  id: string;
  fromNodeId: string; // 'reception' | 'gate' | 'tools' | 'whiteboard' | 'kiosk' | DepartmentId
  toNodeId: string;
  kind: PacketKind;
  label: string;
  createdAt: string;
}

export interface FeedEntry {
  id: string;
  timestamp: string;
  tag: string;
  message: string;
  nodeId: string;
  level: 'info' | 'success' | 'warning' | 'error';
}

export interface OfficeSnapshot {
  defaultWorkspacePath: string;
  profiles: AccountProfile[];
  activeProfileId: string | null;
  projects: Project[];
  activeMission: Mission | null;
  recentMissions: Array<
    Pick<
      Mission,
      'id' | 'title' | 'status' | 'runtimeMode' | 'resolvedMode' | 'createdAt' | 'activeAccountId' | 'hasUndoBackup'
    >
  >;
  completedMissionsCount: number;
  feed: FeedEntry[];
}

export type OfficeEvent =
  | { type: 'auth.ok'; expiresAt: string }
  | { type: 'snapshot'; snapshot: OfficeSnapshot }
  | { type: 'profiles.updated'; profiles: AccountProfile[]; activeProfileId: string | null }
  | { type: 'mission.updated'; mission: Mission }
  | { type: 'agent.stream'; missionId: string; agentId: string; chunk: string; tokensEstimated: number }
  | { type: 'project.updated'; project: Project }
  | { type: 'project.deleted'; projectId: string }
  | { type: 'project.message'; projectId: string; message: ProjectMessage }
  | { type: 'project.stream'; projectId: string; messageId: string; chunk: string }
  | { type: 'office.packet'; packet: OfficePacketEvent }
  | { type: 'feed.entry'; entry: FeedEntry };

export interface CreateProfileRequest {
  label: string;
  department?: string;
  slotIndex?: number;
  assignedStages?: PipelineStageKey[];
  model?: string;
}

export interface CreateProjectRequest {
  name: string;
  workspacePath: string;
  summary?: string;
  decisions?: string[];
  activeGoals?: string[];
}

export type UpdateProjectRequest = Partial<{
  name: string;
  workspacePath: string;
}>;

export type UpdateProjectContextRequest = Partial<ProjectContextPack>;

export interface SendProjectMessageRequest {
  content: string;
  runtimeMode: RuntimeMode;
  leadMode?: ProjectLeadMode;
  webSearchEnabled?: boolean;
}

export interface ProjectDetailResponse {
  project: Project;
  messages: ProjectMessage[];
  recentMissions: Array<
    Pick<
      Mission,
      'id' | 'title' | 'status' | 'runtimeMode' | 'resolvedMode' | 'createdAt' | 'activeAccountId' | 'hasUndoBackup'
    >
  >;
  contextPreview: string;
}

export interface StartMissionRequest {
  projectId?: string | null;
  title?: string;
  prompt: string;
  workspacePath: string;
  runtimeMode: RuntimeMode;
  webSearchEnabled: boolean;
  workflowMode?: WorkflowMode;
}

export interface ApprovalDecisionRequest {
  decision: 'approve' | 'revise';
  approvedChangeIds?: string[];
  feedback?: string;
}
