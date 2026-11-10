import type { RunRecord } from '@keeco/agent-runtime';
import type { Agent } from '@keeco/harness/runtime/agent';
import type { SessionStore } from '@keeco/plugins/builtin/sessions';

/** Project existing Harness decisions into their run's ordinary process history.
 * This is a read projection: it neither evaluates policies nor changes execution.
 */
export async function recordSessionDecisions(
  store: Pick<SessionStore, 'appendEvents'>,
  run: RunRecord,
  agent: Agent
): Promise<void> {
  const context = run.input.sessionContext;
  if (!context) return;
  for (const record of agent.ctx.get('decision')?.records(agent.session) ?? []) {
    const pending = !record.outcome || record.outcome.status === 'pending';
    if (pending && record.providerKind !== 'human') continue;
    const status = record.applied ? 'applied' : (record.outcome?.status ?? 'pending');
    const eventId = `decision:${record.id}:${status}`;
    await store.appendEvents({ tenantId: run.tenantId }, context.sessionId, [
      {
        eventId,
        type: pending ? 'decision.requested' : 'decision.recorded',
        source: { kind: 'run', id: run.id, eventId },
        actor: { type: 'service', id: 'run-projection' },
        itemId: `decision:${record.id}`,
        payload: {
          runId: run.id,
          sourceInputSeq: context.sourceInputSeq ?? null,
          answeringInputSeq: context.answeringInputSeq ?? null,
          timelineAt: record.requestedAt,
          decision: {
            id: record.id,
            point: record.request.point,
            providerKind: record.providerKind,
            choice:
              record.applied?.choice ??
              (record.outcome?.status === 'resolved' ? record.outcome.choice : null),
            status
          }
        },
        occurredAt: new Date(record.requestedAt)
      }
    ]);
  }
}
