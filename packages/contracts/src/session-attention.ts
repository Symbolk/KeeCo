import type { SessionItemView } from './session-events.js';
import type { ConnectionInteractionView } from './connection-interaction.js';

/** Minimal authorized read model shared by dashboard and companion. */
export interface SessionAttentionDetail {
  session: {
    id: string;
    title: string;
    lifecycle: 'open' | 'archived' | 'tombstoned';
    stopEpoch: number;
  };
  role: string;
}
export interface SessionAttentionPage {
  sessions: {
    detail: SessionAttentionDetail;
    items: SessionItemView[];
    connections?: ConnectionInteractionView[];
  }[];
  failed: number;
  nextCursor: string | null;
}
