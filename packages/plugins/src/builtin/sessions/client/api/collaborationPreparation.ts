import type { CollaborationRunPreparationStageView } from '@keeco/shared/api/types';

const stages = new Set(['capabilities', 'runtime', 'context', 'model', 'waiting_model', 'ready']);

export function mergePreparationStages(
  ...sources: unknown[]
): CollaborationRunPreparationStageView[] {
  const bySequence = new Map<number, CollaborationRunPreparationStageView>();
  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      if (
        !item ||
        !Number.isSafeInteger(item.sequence) ||
        item.sequence < 1 ||
        !stages.has(item.stage) ||
        typeof item.createdAt !== 'string' ||
        !Number.isFinite(Date.parse(item.createdAt))
      )
        continue;
      bySequence.set(item.sequence, {
        sequence: item.sequence,
        stage: item.stage,
        createdAt: item.createdAt
      });
    }
  }
  return [...bySequence.values()].sort((a, b) => a.sequence - b.sequence);
}
