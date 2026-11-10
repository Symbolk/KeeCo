import type { SessionGoalView } from './types';

export const goalStatusLabels: Record<SessionGoalView['status'], string> = {
  active: '运行中',
  paused: '已暂停',
  complete: '已完成',
  stopped: '已停止',
  budget_exhausted: '已达到预算限制'
};

const attentionText: Record<import('@keeco/contracts').SessionGoalAttention['reason'], string> = {
  calendar_watch_authority_changed: '会话授权已变更。请核对日程后重新启用观察。',
  calendar_change_unconfirmed: '这次改期尚无成功回执。请查看原日程，再决定是否继续跟进。',
  calendar_conflict: '两项待办关联的日程时间重叠。请查看日程，处理后可继续跟进。',
  calendar_watch_unavailable: '无法读取所选待办或日程。请检查关联和读取权限后再继续。',
  model_unavailable:
    '所选模型当前不可用或授权已变化。请检查模型连接与授权，再重试续行。需要更换模型时，请在输入框选择后创建新目标。',
  project_unavailable: '项目目录当前不可访问。请检查目录连接与访问授权，再重试续行。',
  resources_unavailable: '目标所用的附件或资料当前不可访问。请检查资料版本与访问授权，再重试续行。',
  capability_unavailable:
    '所选技能、插件、连接或智能体当前不可用。请检查安装状态、版本与授权，再重试续行。',
  authorization_required: '目标的执行授权已变化。请检查账号与资源授权，再重试续行。',
  execution_unavailable:
    '本次续行未获准执行，目标已暂停。请检查模型、能力与项目设置后重试；本次没有占用续行次数。'
};
export function goalAttentionText(
  attention: import('@keeco/contracts').SessionGoalAttention | null | undefined
): string | undefined {
  if (attention?.kind === 'execution_failed')
    return '本次执行失败，持续目标已暂停。查看会话中的失败原因后可重试续行。';
  if (
    attention?.kind === 'blocked' &&
    (attention.reason === 'calendar_conflict' ||
      attention.reason === 'calendar_watch_unavailable' ||
      attention.reason === 'calendar_watch_authority_changed' ||
      attention.reason === 'calendar_change_unconfirmed')
  )
    return attentionText[attention.reason];
  if (attention?.kind === 'blocked')
    return '目标遇到阻碍，已暂停推进。查看待回答的问题或缺少的条件后再继续。';
  if (attention?.kind !== 'admission_refused') return undefined;
  return attentionText[attention.reason] ?? attentionText.execution_unavailable;
}
