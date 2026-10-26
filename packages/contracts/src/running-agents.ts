import type { ExternalAgentProvider } from './external-agents.js';

/** Task identities come from the run/call owner; one session may contain multiple tasks. */
export interface RunningAgentGroup {
  key: 'keeco' | ExternalAgentProvider;
  name: string;
  taskCount: number;
  sessions: Array<{
    sessionId?: string;
    /** External protocol reference; resolved by the trusted host only on open. */
    nativeRef?: string;
    title: string;
    taskCount: number;
  }>;
  scope: 'keeco' | 'local';
}
export interface RunningAgentsSnapshot {
  observedAt: string;
  agents: RunningAgentGroup[];
  /** Unsupported observations are not zero tasks. No history/mtime-based guesses. */
  originalApps: Array<{
    provider: ExternalAgentProvider;
    state: 'ready' | 'unavailable' | 'unsupported' | 'connection-required';
    coverage?: 'local-sessions' | 'connected-instance';
  }>;
}
