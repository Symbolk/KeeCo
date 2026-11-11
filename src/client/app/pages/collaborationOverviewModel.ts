import type { CollaborationRunView } from '@keeco/shared/api';
import { parseAskHumanHelpSchema } from '@keeco/plugins/builtin/sessions/client';
import { isCollaborationWorkArtifact } from './collaborationArtifactView';
import type { CollaborationReferenceItem } from './collaborationSideItems';

export function collaborationInputQuestionTitle(prompt: string) {
  const schema = prompt.match(/```ask-human-help[^\n]*\n([\s\S]*?)```/)?.[1];
  return schema
    ? parseAskHumanHelpSchema(schema)?.title || '补充信息'
    : prompt.trim() || '补充信息';
}

/** Counts work that actually exists in the persisted plan. A direct run has no invented steps. */
export function collaborationOverviewProgress(run?: CollaborationRunView) {
  const steps = run?.steps ?? [];
  const completed = steps.filter((step) => step.status === 'succeeded').length;
  return {
    total: steps.length,
    completed,
    percent: steps.length ? Math.round((completed / steps.length) * 100) : undefined,
    label: run?.presentation.label || '正在准备任务',
    detail: run?.presentation.detail || '',
    currentStep: steps.find((step) => step.status === 'running')
  };
}

export function collaborationWorkspaceReferences(items: CollaborationReferenceItem[]) {
  return {
    artifacts: items.filter(isCollaborationWorkArtifact),
    sources: items.filter((item) => item.kind === 'citation' || item.kind === 'upload')
  };
}
