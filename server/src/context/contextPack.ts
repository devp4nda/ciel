import type { Mission, Project, ProjectMessage } from '@mao/shared';

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function formatMissionDigest(mission: Mission): string {
  const completedStages = mission.stages.filter((s) => s.status === 'completed' && s.output.trim());
  const finalStage = completedStages[completedStages.length - 1];
  const appliedCount = mission.stagedChanges.filter((c) => c.status === 'applied').length;
  const pendingCount = mission.stagedChanges.filter((c) => c.status === 'pending').length;

  const parts: string[] = [
    `[${mission.resolvedMode} | ${mission.status}${mission.activeAccountId ? ` | account=${mission.activeAccountId}` : ''}] "${truncateText(mission.title, 72)}"`,
  ];

  if (appliedCount > 0) {
    parts.push(`applied ${appliedCount} file(s)`);
  } else if (pendingCount > 0) {
    parts.push(`${pendingCount} file(s) awaiting diff approval`);
  }

  if (finalStage) {
    parts.push(`Output: ${truncateText(finalStage.output, 280)}`);
  }

  return parts.join(' — ');
}

export interface BuildProjectContextPackInput {
  project: Project;
  recentMessages: ProjectMessage[];
  recentMissions: Mission[];
  excludeMessageId?: string;
  maxChars?: number;
}

export function buildProjectContextPack(input: BuildProjectContextPackInput): string {
  const maxChars = Math.max(1200, input.maxChars ?? 6000);
  const { project } = input;

  const headerSections: string[] = [
    '## PORTABLE PROJECT CONTEXT PACK (Ciel Local Memory — Account-Agnostic)',
    `Project: ${project.name} (${project.id})`,
    `Workspace Folder: ${project.workspacePath}`,
  ];

  const summary = project.context.summary.trim();
  headerSections.push(`Project Summary:\n${summary || '(No project summary recorded yet.)'}`);

  if (project.context.decisions.length > 0) {
    headerSections.push(
      `Pinned Key Decisions:\n${project.context.decisions.map((d) => `- ${d}`).join('\n')}`,
    );
  } else {
    headerSections.push('Pinned Key Decisions:\n- (None pinned yet.)');
  }

  if (project.context.activeGoals.length > 0) {
    headerSections.push(
      `Active Goals:\n${project.context.activeGoals.map((g) => `- ${g}`).join('\n')}`,
    );
  } else {
    headerSections.push('Active Goals:\n- (None listed yet.)');
  }

  const baseBlock = headerSections.join('\n\n');
  if (baseBlock.length >= maxChars) {
    return `${baseBlock.slice(0, maxChars - 1)}…`;
  }

  let remainingBudget = maxChars - baseBlock.length - 4;
  const optionalSections: string[] = [];

  // Include recent relevant mission digests (up to 5)
  const relevantMissions = input.recentMissions
    .filter((m) => m.status === 'completed' || m.status === 'waiting_approval' || m.status === 'paused_limit')
    .slice(0, 5);

  if (relevantMissions.length > 0 && remainingBudget > 180) {
    const digestLines: string[] = [];
    let digestChars = 0;
    const digestBudget = Math.min(Math.floor(remainingBudget * 0.45), 1800);
    for (const m of relevantMissions) {
      const line = `- ${formatMissionDigest(m)}`;
      if (digestLines.length > 0 && digestChars + line.length + 1 > digestBudget) break;
      digestLines.push(line);
      digestChars += line.length + 1;
    }
    if (digestLines.length > 0) {
      const block = `Recent Delegated Task Digests:\n${digestLines.join('\n')}`;
      optionalSections.push(block);
      remainingBudget -= block.length + 2;
    }
  }

  // Include newest completed user/lead turns within remaining budget, rendered chronologically
  const eligibleMessages = input.recentMessages.filter(
    (m) =>
      m.id !== input.excludeMessageId &&
      m.status === 'completed' &&
      (m.role === 'user' || m.role === 'lead') &&
      m.content.trim().length > 0,
  );

  if (eligibleMessages.length > 0 && remainingBudget > 140) {
    const selectedReversed: string[] = [];
    let used = 0;
    const msgHeader = 'Recent Lead Conversation History (oldest to newest):';
    const budgetForLines = Math.max(0, remainingBudget - msgHeader.length - 4);

    for (let i = eligibleMessages.length - 1; i >= 0; i--) {
      const m = eligibleMessages[i];
      const speaker =
        m.role === 'user'
          ? '[User]'
          : `[Ciel${m.profileLabel ? ` via ${m.profileLabel}` : ''}]`;
      const formatted = `${speaker}: ${truncateText(m.content, 520)}`;
      if (selectedReversed.length > 0 && used + formatted.length + 1 > budgetForLines) {
        break;
      }
      if (selectedReversed.length === 0 && formatted.length > budgetForLines) {
        selectedReversed.push(truncateText(formatted, budgetForLines));
        break;
      }
      selectedReversed.push(formatted);
      used += formatted.length + 1;
    }

    if (selectedReversed.length > 0) {
      optionalSections.push(`${msgHeader}\n${selectedReversed.reverse().join('\n')}`);
    }
  }

  return [baseBlock, ...optionalSections].join('\n\n');
}
