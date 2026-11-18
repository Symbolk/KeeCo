/** Session bookkeeping and conversation surfaces: nothing outside the session changes. */
export const SESSION_INTERNAL_TOOLS: ReadonlySet<string> = new Set([
  'tools.load',
  'catalog.search',
  'catalog.result',
  'office.capabilities',
  'agent.plan',
  'agent.finish',
  'agent.result',
  'session.evidence.read',
  'session.meeting.read',
  'session.meeting.next',
  'session.meeting.update',
  'session.question',
  'session.delegate',
  'session.surface.publish',
  'genui.catalog',
  'genui.publish',
  'session.prompt',
  'intent.suggest',
  'session.resource.link',
  'session.title'
]);

/** Exact read-only Office schema discovery; no document resource is accessed. */
export function isOfficeMetadataDiscovery(
  capability: string,
  args?: Record<string, unknown>
): boolean {
  return (
    capability === 'office.capabilities' ||
    (capability === 'session.office' && args?.['operation'] === 'capabilities')
  );
}
