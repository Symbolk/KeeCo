export const decisionChoiceLabels: Record<string, string> = {
  complete: '确认完成',
  continue: '继续检查和执行',
  block: '停止本任务',
  retry: '重试模型请求',
  replan: '调整方案后继续',
  propagate: '停止本次尝试'
};

/** Render only recorded choices, without inferring a decision from an answer or error. */
export function decisionSummary(decision: {
  point: string;
  providerKind: string;
  choice: string | null;
  status: string;
}): string | null {
  // Legacy automatic termination is an execution outcome, not a meaningful
  // recovery choice. Keep the durable record; present the actual failure once.
  if (
    decision.point === 'agent.failure.recover' &&
    decision.providerKind !== 'human' &&
    decision.choice === 'propagate' &&
    decision.status === 'applied'
  )
    return null;
  const point =
    decision.point === 'agent.turn.complete'
      ? '完成判断'
      : decision.point === 'agent.failure.recover'
        ? '失败恢复'
        : decision.point;
  const choice = decision.choice
    ? (decisionChoiceLabels[decision.choice] ?? decision.choice)
    : '未作出决定';
  return `${point} · ${decision.providerKind === 'human' ? '人工' : '自动'} · ${choice}${decision.status === 'applied' ? '' : '（未应用）'}`;
}
