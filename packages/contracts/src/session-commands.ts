import type { AssetText } from './asset-localization.js';
/** Serializable command contributions; UI effects never confer resource authority. */
export type SessionCommandAction =
  | { type: 'task-mode'; mode: 'ask' | 'plan' | 'execute' }
  | { type: 'goal' }
  | { type: 'compact' }
  | { type: 'permission' };

export interface SessionCommandDefinition {
  id: string;
  command: string;
  name: AssetText;
  i18n?: import('./asset-localization.js').AssetI18n | undefined;
  description: AssetText;
  plugin: string;
  icon?: string;
  version: string;
  action: SessionCommandAction;
}
