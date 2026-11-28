/** Session primitives may use this namespace. Product plugins use their own tool IDs. */
export const sessionToolNamespaces = {
  sessions: [
    'session.member.result',
    'session.prompt',
    'session.attachment.read',
    'session.evidence.read',
    'session.targets',
    'session.delegation.events',
    'session.delegation.respond',
    'session.delegation.cancel',
    'session.delegate',
    'session.continue.remote',
    'session.delegations',
    'session.surface.publish',
    'session.resource.read',
    'session.resource.link',
    'session.title'
  ],
  interactions: ['session.question'],
  'session-management': [
    'session.search',
    'session.read',
    'session.messages.read',
    'session.status',
    'session.current',
    'session.create',
    'session.update',
    'session.archive',
    'session.restore',
    'session.project.assign'
  ]
} as const;

const reservedTools = new Set<string>(Object.values(sessionToolNamespaces).flat());

export function assertSessionToolNamespace(id: string) {
  if (/^session[._]/.test(id) && !reservedTools.has(id))
    throw new Error(`reserved_session_tool_namespace:${id}`);
}
