import { describe, expect, it } from 'vitest';
import type { CollaborationRunActivityView } from '@tlaic/shared/api';
import { pluginLifecyclePresentation } from './pluginLifecyclePresentation';

function activity(phase: 'released' | 'draining' | 'revoked'): CollaborationRunActivityView {
  return {
    kind: 'plugin',
    status: phase === 'draining' ? 'running' : 'succeeded',
    scope: 'run',
    title: '已删除包的历史名称',
    lifecycle: {
      usageId: 'usage-1',
      action: phase === 'revoked' ? 'revoke' : 'detach',
      phase,
      settlement: phase === 'draining' ? 'attention_required' : 'confirmed',
      reason: 'execution_end',
      attentionCode: phase === 'draining' ? 'cancel_unconfirmed' : '',
      transitions: []
    }
  };
}

describe('plugin lifecycle presentation', () => {
  it('distinguishes binding release from disposal and forgetting context', () => {
    const result = pluginLifecyclePresentation(activity('released'))!;
    expect(result.title).toContain('已删除包的历史名称');
    expect(result.title).toContain('本次绑定已解除');
    expect(result.detail).toContain('不代表远端服务被销毁');
    expect(result.detail).toContain('不会抹除已读上下文');
  });
  it('keeps unconfirmed termination actionable after the business result', () => {
    const result = pluginLifecyclePresentation(activity('draining'))!;
    expect(result.needsAttention).toBe(true);
    expect(result.detail).toContain('仍待释放');
    expect(result.detail).toContain('任务结束清理');
  });
  it('does not equate revocation with stopping an in-flight call', () => {
    expect(pluginLifecyclePresentation(activity('revoked'))?.detail).toContain(
      '在途执行是否终止须另行确认'
    );
  });
});
