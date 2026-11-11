import type { CollaborationEventView } from '@keeco/shared/api/types';

export interface Subscriber {
  onEvent: (event: CollaborationEventView) => void;
  onSync?: () => void;
  cursor: number;
}

export interface Subscription {
  listeners: Set<Subscriber>;
  cursor: number;
  connected: boolean;
  stop: () => void;
}
