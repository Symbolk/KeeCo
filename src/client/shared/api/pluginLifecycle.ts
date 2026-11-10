import type { CollaborationRunActivityView, PluginLifecycleActivityView } from './types';

const phases = {
  attach: ['requested', 'preparing', 'waiting_boundary', 'active', 'rejected'],
  detach: ['requested', 'waiting_boundary', 'quiescing', 'draining', 'released', 'rejected'],
  revoke: ['requested', 'revoked', 'rejected'],
  dispose: ['requested', 'stopping', 'disposed', 'rejected']
} as const;
const terminal = new Set(['active', 'released', 'revoked', 'disposed', 'rejected']);
const settlements = new Set(['pending', 'attention_required', 'confirmed']);

/** Validate closed lifecycle semantics; unknown cleanup must never look successful. */
export function parsePluginLifecycle(
  value: unknown,
  status: CollaborationRunActivityView['status']
): PluginLifecycleActivityView | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  if (
    typeof item.usageId !== 'string' ||
    !item.usageId ||
    item.usageId.length > 128 ||
    typeof item.action !== 'string' ||
    !Object.hasOwn(phases, item.action)
  )
    return undefined;
  const action = item.action as PluginLifecycleActivityView['action'];
  const allowed: readonly string[] = phases[action];
  const phase = String(item.phase);
  const settlement = String(item.settlement);
  if (
    !allowed.includes(phase) ||
    !settlements.has(settlement) ||
    !['user_request', 'execution_end', 'policy', 'security'].includes(String(item.reason)) ||
    ![
      '',
      'cancel_unconfirmed',
      'cleanup_timeout',
      'authority_unavailable',
      'confirmation_invalid'
    ].includes(String(item.attentionCode ?? '')) ||
    (settlement === 'attention_required') !== Boolean(item.attentionCode) ||
    terminal.has(phase) !== (settlement === 'confirmed')
  )
    return undefined;
  const expected =
    phase === 'rejected'
      ? 'failed'
      : terminal.has(phase)
        ? 'succeeded'
        : ['requested', 'waiting_boundary'].includes(phase)
          ? 'pending'
          : 'running';
  if (
    status !== expected ||
    !Array.isArray(item.transitions) ||
    !item.transitions.length ||
    item.transitions.length > 256
  )
    return undefined;
  let lastRevision = 0;
  let lastTime = -Infinity;
  const transitions: PluginLifecycleActivityView['transitions'] = [];
  for (const raw of item.transitions) {
    if (!raw || typeof raw !== 'object') return undefined;
    const fact = raw as Record<string, unknown>;
    const time = typeof fact.occurredAt === 'string' ? Date.parse(fact.occurredAt) : NaN;
    if (
      !Number.isSafeInteger(fact.revision) ||
      Number(fact.revision) !== lastRevision + 1 ||
      !allowed.includes(String(fact.phase)) ||
      !settlements.has(String(fact.settlement)) ||
      terminal.has(String(fact.phase)) !== (fact.settlement === 'confirmed') ||
      !Number.isFinite(time) ||
      time < lastTime
    )
      return undefined;
    lastRevision = Number(fact.revision);
    lastTime = time;
    transitions.push({
      revision: lastRevision,
      phase: fact.phase as PluginLifecycleActivityView['phase'],
      settlement: fact.settlement as PluginLifecycleActivityView['settlement'],
      occurredAt: fact.occurredAt as string
    });
  }
  const last = transitions.at(-1)!;
  if (last.phase !== phase || last.settlement !== settlement) return undefined;
  return {
    usageId: item.usageId,
    action,
    phase: phase as PluginLifecycleActivityView['phase'],
    settlement: settlement as PluginLifecycleActivityView['settlement'],
    reason: item.reason as PluginLifecycleActivityView['reason'],
    attentionCode: (item.attentionCode ?? '') as PluginLifecycleActivityView['attentionCode'],
    transitions
  };
}
