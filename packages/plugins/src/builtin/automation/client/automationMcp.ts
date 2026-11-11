import {
  automationApi,
  type AutomationTask,
  type AutomationTaskRequest
} from '@keeco/plugins/builtin/automation/client/api';
import { getActiveTenantScope } from '@keeco/shared/api/tenantScope';

export type ConfirmedAutomationRequest = AutomationTaskRequest & { idempotencyKey: string };

/** A confirmed form creates its actual enabled/paused state in one transaction.
 * Replaying the durable write returns the task's current state, including later user edits. */
export async function createConfirmedAutomation(
  request: ConfirmedAutomationRequest,
  context: { tenantId: string; assertActive: () => void }
): Promise<AutomationTask> {
  const scope = getActiveTenantScope();
  context.assertActive();
  const task = await automationApi.createTask({ ...request, source: 'agent_authored' });
  context.assertActive();
  if (getActiveTenantScope() !== scope || task.tenantId !== context.tenantId) {
    throw new Error('工作空间已切换，任务结果保存在原空间。');
  }
  return task;
}
