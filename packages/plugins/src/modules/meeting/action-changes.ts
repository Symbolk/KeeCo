import type { MeetingActionChange, MeetingDigest } from '@keeco/contracts';

type Action = MeetingDigest['actions'][number];
const sameAction = (left: Action, right: Action) =>
  left.text === right.text &&
  left.owner === right.owner &&
  left.due === right.due &&
  left.topic === right.topic &&
  [...new Set(left.sources)].sort((a, b) => a - b).join(',') ===
    [...new Set(right.sources)].sort((a, b) => a - b).join(',');

/** Require an explicit, cited disposition, never infer whether a commitment
 * was fulfilled, withdrawn or superseded from a model's replacement list. */
export function validateMeetingActionChanges(
  previous: readonly Action[],
  next: readonly Action[],
  changes: readonly MeetingActionChange[],
  through: number
): number[][] {
  const predecessors = next.map((): number[] => []);
  const reviewed = new Set<number>();
  for (const change of changes) {
    if (!previous[change.previousIndex] || reviewed.has(change.previousIndex))
      throw new Error(
        'actionChanges.previousIndex 必须对应当前版本中唯一的待办位置（从 0 开始）。'
      );
    if (change.sources.some((source) => source > through))
      throw new Error('待办变更引用了尚未读取的转写片段。');
    if (change.nextIndex !== null) {
      const replacement = next[change.nextIndex];
      if (!replacement)
        throw new Error('actionChanges.nextIndex 必须对应本次提交的待办位置（从 0 开始）。');
      predecessors[change.nextIndex]!.push(change.previousIndex);
      if (change.sources.some((source) => !replacement.sources.includes(source)))
        throw new Error('修改后的待办必须包含 actionChanges 声明的变更依据。');
    }
    reviewed.add(change.previousIndex);
  }
  const missing: number[] = [];
  for (const [index, action] of previous.entries()) {
    if (reviewed.has(index)) continue;
    const target = next.findIndex(
      (candidate, position) => !predecessors[position]!.length && sameAction(action, candidate)
    );
    if (target < 0) missing.push(index);
    else predecessors[target]!.push(index);
  }
  if (missing.length)
    throw new Error(
      `已有待办 ${missing.join('、')} 被修改或移除但未说明去向。请保留原待办，或在 actionChanges 中逐项提供 previousIndex、nextIndex（明确撤回才为 null）、reason 和 sources；改期仍须保留对应待办，不能只写入摘要或决定。`
    );
  return predecessors;
}
