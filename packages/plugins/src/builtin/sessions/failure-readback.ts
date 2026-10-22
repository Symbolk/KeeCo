/** Failure text is diagnostic history, never successful resource evidence.
 * Resource owners whose readers require committed content cannot authorize a
 * failed receipt through that contract. Keep their original failure in context
 * until they provide a dedicated failure authorization path. */
export function toolFailureReadbackSupported(tool: string): boolean {
  return ![
    'memory.read',
    'session.office',
    'session.meeting.read',
    'agent.result',
    'session.evidence.read'
  ].includes(tool);
}
