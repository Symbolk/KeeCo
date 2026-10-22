import type { AgendaEvent, AgendaSource } from '@keeco/contracts';

export interface AgendaStore {
  coordinate<T>(accountId: string, action: () => Promise<T>): Promise<T>;
  projectId(accountId: string): Promise<string | null>;
  saveProjectId(accountId: string, projectId: string): Promise<void>;
  sources(accountId: string): Promise<AgendaSource[]>;
  saveSource(accountId: string, source: AgendaSource): Promise<void>;
  events(accountId: string): Promise<AgendaEvent[]>;
  saveEvent(accountId: string, event: AgendaEvent): Promise<void>;
}
