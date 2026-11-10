export const H2H_CAPABILITIES = [
  'agent.capabilities',
  'agent.finish',
  'agent.result',
  'memory.read',
  'memory.write',
  'session.prompt',
  'intent.suggest',
  'session.continuation'
] as const;
export function h2hAllows(capability: string): boolean {
  return (H2H_CAPABILITIES as readonly string[]).includes(capability);
}

/** Baseline manual tasks; additional KeeCo operations require explicit delegation below. */
export const COMPANION_TASK_CAPABILITIES = [
  ...H2H_CAPABILITIES,
  'agent.plan',
  'session.question',
  'session.attachment.read',
  'session.evidence.read',
  'session.surface.publish',
  'genui.catalog',
  'genui.publish',
  'skill.read'
] as const;
/** Explicitly delegated native management operations; resource grants still apply. */
export const COMPANION_DELEGABLE_CAPABILITIES = [
  'agenda.events.read',
  'agenda.events.create',
  'session.delegate',
  'session.targets',
  'session.continue.remote',
  'session.delegations',
  'session.delegation.events',
  'session.delegation.cancel',
  'session.current',
  'session.search',
  'session.read',
  'session.messages.read',
  'session.status',
  'session.create',
  'project.search',
  'project.read',
  'project.create',
  'project.update',
  'project.materials.list',
  'web.search',
  'web.fetch'
] as const;
export function companionTaskAllows(
  capability: string,
  delegatedTools: readonly string[] = []
): boolean {
  return (
    (COMPANION_TASK_CAPABILITIES as readonly string[]).includes(capability) ||
    ((COMPANION_DELEGABLE_CAPABILITIES as readonly string[]).includes(capability) &&
      delegatedTools.includes(capability))
  );
}
