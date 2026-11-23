import { describe, expect, it } from 'vitest';
import { classifyPrompt } from '@mao/shared';

describe('Ciel smart prompt triage', () => {
  it('routes direct questions and explanations to quick_ask (1 read-only stage)', () => {
    const q1 = classifyPrompt('How does authentication work in this repo?', 'auto');
    expect(q1.resolvedMode).toBe('quick_ask');
    expect(q1.activeStages).toEqual(['research']);
    expect(q1.requiresApproval).toBe(false);
    expect(q1.autoApplyEdits).toBe(false);

    const q2 = classifyPrompt('Explain how the WebSocket reconnect works', 'auto');
    expect(q2.resolvedMode).toBe('quick_ask');
  });

  it('routes small localized edits to quick_edit (1 stage + lightweight diff review, never auto-applying)', () => {
    const e1 = classifyPrompt('Fix typo in README.md', 'auto');
    expect(e1.resolvedMode).toBe('quick_edit');
    expect(e1.activeStages).toEqual(['code_draft']);
    expect(e1.requiresApproval).toBe(true);
    expect(e1.autoApplyEdits).toBe(false);

    const e2 = classifyPrompt('Rename helper to formatTask in utils.ts', 'auto');
    expect(e2.resolvedMode).toBe('quick_edit');

    const e3 = classifyPrompt('Update the button label', 'auto');
    expect(e3.resolvedMode).toBe('quick_edit');
  });

  it('routes research, comparison, and spec requests to research_spec (2 read-only stages)', () => {
    const r1 = classifyPrompt('Research WebSocket backoff strategies', 'auto');
    expect(r1.resolvedMode).toBe('research_spec');
    expect(r1.activeStages).toEqual(['research', 'planning']);
    expect(r1.requiresApproval).toBe(false);
    expect(r1.autoApplyEdits).toBe(false);

    const r2 = classifyPrompt('Plan an architecture spec for background jobs', 'auto');
    expect(r2.resolvedMode).toBe('research_spec');
  });

  it('routes multi-file builds, destructive verbs, and ambiguous briefs to full 5-stage pipeline', () => {
    const d1 = classifyPrompt('Delete legacy logs from the directory', 'auto');
    expect(d1.resolvedMode).toBe('full');
    expect(d1.requiresApproval).toBe(true);

    const b1 = classifyPrompt('Build a clean task queue helper', 'auto');
    expect(b1.resolvedMode).toBe('full');
    expect(b1.activeStages).toEqual(['reasoning', 'research', 'planning', 'code_draft']);

    const a1 = classifyPrompt('Verify pause on limit and resume on same profile', 'auto');
    expect(a1.resolvedMode).toBe('full');
  });

  it('honors explicit manual workflow mode overrides', () => {
    const forcedAsk = classifyPrompt('Build an entire SaaS billing engine', 'quick_ask');
    expect(forcedAsk.resolvedMode).toBe('quick_ask');
    expect(forcedAsk.activeStages).toEqual(['research']);

    const forcedEdit = classifyPrompt('Delete temp file', 'quick_edit');
    expect(forcedEdit.resolvedMode).toBe('quick_edit');
    expect(forcedEdit.requiresApproval).toBe(true);
    expect(forcedEdit.autoApplyEdits).toBe(false);

    const forcedFull = classifyPrompt('What time is it?', 'full');
    expect(forcedFull.resolvedMode).toBe('full');
    expect(forcedFull.requiresApproval).toBe(true);
  });
});
