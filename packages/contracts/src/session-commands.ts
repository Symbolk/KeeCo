/** Serializable command contributions; UI effects never confer resource authority. */
export type SessionCommandAction =
  | { type: 'task-mode'; mode: 'ask' | 'plan' | 'execute' }
  | { type: 'goal' }
  | { type: 'compact' }
  | { type: 'permission' };

export interface SessionCommandDefinition {
  id: string;
  command: string;
  name: string;
  description: string;
  plugin: string;
  version: string;
  action: SessionCommandAction;
}
