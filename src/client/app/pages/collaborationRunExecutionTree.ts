import type { CollaborationRunStepView } from '@tlaic/shared/api';

export interface CollaborationRunExecutionTreeNode {
  step: CollaborationRunStepView;
  /** Visual depth below the owning Collaboration Run root. */
  depth: number;
  /** User-facing collaboration relationship; never contains internal step ids. */
  relation: string;
}

const roleLabels: Record<CollaborationRunStepView['role'], string> = {
  delegate: '执行',
  review: '复核',
  synthesize: '汇总'
};

function stepDependencies(step: CollaborationRunStepView): string[] {
  return Array.isArray(step.dependsOn) ? step.dependsOn : [];
}

// The durable plan remains the source of truth. This helper only derives a
// presentation tree from its public role/dependency projection. Legacy broken
// references and cycles fail soft at the first level instead of hiding the run.
export function buildCollaborationRunExecutionTree(
  steps: CollaborationRunStepView[]
): CollaborationRunExecutionTreeNode[] {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const depths = new Map<string, number>();
  const unresolved = new Set(steps.map((step) => step.id));

  for (let pass = 0; pass < steps.length; pass += 1) {
    let progressed = false;
    for (const step of steps) {
      if (!unresolved.has(step.id)) continue;
      const dependencies = stepDependencies(step).filter((id) => byId.has(id));
      if (dependencies.some((id) => !depths.has(id))) continue;
      const parentDepth = dependencies.reduce(
        (maximum, id) => Math.max(maximum, depths.get(id) ?? 0),
        0
      );
      depths.set(step.id, Math.min(parentDepth + 1, 3));
      unresolved.delete(step.id);
      progressed = true;
    }
    if (!progressed) break;
  }
  for (const id of unresolved) depths.set(id, 1);

  return steps.map((step) => {
    const dependencies = stepDependencies(step)
      .map((id) => byId.get(id))
      .filter((dependency): dependency is CollaborationRunStepView => Boolean(dependency));
    const role = roleLabels[step.role];
    let relation = `${role} · 独立任务`;
    if (dependencies.length === 1) {
      relation = `${role} · 接续 ${dependencies[0].agentName || '上一步'}`;
    } else if (dependencies.length > 1) {
      relation = `${role} · 汇合 ${dependencies.length} 个步骤`;
    }
    return { step, depth: depths.get(step.id) ?? 1, relation };
  });
}
