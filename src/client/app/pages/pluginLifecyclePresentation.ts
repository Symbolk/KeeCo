import type { CollaborationRunActivityView } from '@tlaic/shared/api';

const labels = {
  requested: '请求已受理',
  preparing: '正在准备绑定',
  waiting_boundary: '等待安全边界',
  active: '已启用本次绑定',
  quiescing: '停止新分配',
  draining: '等待在途使用结束',
  released: '本次绑定已解除',
  revoked: '已禁止新授权',
  stopping: '正在停止实例',
  disposed: '实例资源已释放',
  rejected: '变更未生效'
} as const;

export function pluginLifecyclePresentation(activity: CollaborationRunActivityView) {
  const lifecycle = activity.lifecycle;
  if (!lifecycle) return undefined;
  let detail: string = labels[lifecycle.phase];
  if (lifecycle.settlement === 'attention_required') {
    detail =
      lifecycle.attentionCode === 'cancel_unconfirmed'
        ? '远端执行尚未确认结束；本次绑定仍待释放'
        : '资源状态仍待确认，需要处理；未标记为释放成功';
  } else if (lifecycle.phase === 'released') {
    detail = '后续不再使用本次绑定；不代表远端服务被销毁，也不会抹除已读上下文';
  } else if (lifecycle.phase === 'revoked') {
    detail = '已禁止新授权；在途执行是否终止须另行确认';
  } else if (lifecycle.phase === 'waiting_boundary') {
    detail = '等待当前使用结束；当前步骤的能力保持不变';
  }
  return {
    kind: 'plugin' as const,
    title: `${activity.title || activity.subject || '插件'} · ${labels[lifecycle.phase]}`,
    detail: `${lifecycle.reason === 'execution_end' ? '任务结束清理 · ' : ''}${detail}`,
    needsAttention: lifecycle.settlement === 'attention_required',
    milestones: lifecycle.transitions.map((transition) => ({
      ...transition,
      label: labels[transition.phase]
    }))
  };
}
