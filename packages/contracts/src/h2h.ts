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
