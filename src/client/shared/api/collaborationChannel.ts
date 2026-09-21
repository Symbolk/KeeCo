import { apiBaseUrl } from './client';
import { getActiveTenantScope } from './tenantScope';
import type { CollaborationEventView } from './types';

const collaborationProtocol = 'tlaic.collaboration-channel.v1';
interface Subscriber {
  onEvent: (event: CollaborationEventView) => void;
  onSync?: () => void;
  cursor: number;
}
interface Subscription {
  listeners: Set<Subscriber>;
  cursor: number;
  connected: boolean;
  stop: () => void;
}
const subscriptions = new Map<string, Subscription>();

function syncSubscriber(subscriber: Subscriber) {
  try {
    subscriber.onSync?.();
  } catch {
    // A view that cannot refresh must not prevent other read models from syncing.
  }
}

function isCollaborationEvent(
  value: unknown,
  collaborationId: string
): value is CollaborationEventView {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<CollaborationEventView>;
  return (
    event.collaborationId === collaborationId &&
    Number.isSafeInteger(event.sequence) &&
    (event.sequence ?? 0) > 0 &&
    typeof event.eventId === 'string' &&
    Boolean(event.eventId) &&
    typeof event.type === 'string' &&
    Boolean(event.type) &&
    typeof event.occurredAt === 'string' &&
    Boolean(event.occurredAt) &&
    Boolean(
      event.actor && typeof event.actor.id === 'string' && typeof event.actor.type === 'string'
    ) &&
    Boolean(event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload))
  );
}

/** One socket per tenant/collaboration. Cursors live as long as the read-model subscription,
 * never in sessionStorage where another view (or signed-in user) could consume them. */
export function subscribeCollaborationEvents(
  collaborationId: string,
  onEvent: (event: CollaborationEventView) => void,
  onSync?: () => void
): () => void {
  if (!collaborationId) return () => undefined;
  const tenantScope = getActiveTenantScope();
  const url = new URL(`${apiBaseUrl()}/api/self/v1/collaboration-channel`, window.location.href);
  url.searchParams.set('collaborationId', collaborationId);
  if (tenantScope) url.searchParams.set('tid', tenantScope);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const key = url.toString();
  let subscription = subscriptions.get(key);
  const isNew = !subscription;
  if (!subscription) {
    subscription = { listeners: new Set(), cursor: 0, connected: false, stop: () => undefined };
    subscriptions.set(key, subscription);
  }
  const channel = subscription;
  const listener: Subscriber = { onEvent, onSync, cursor: channel.cursor };
  channel.listeners.add(listener);
  if (channel.connected) syncSubscriber(listener);
  if (isNew) {
    let stopped = false;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const connect = () => {
      if (stopped || getActiveTenantScope() !== tenantScope) return;
      url.searchParams.set('afterSequence', String(channel.cursor));
      const connection = new WebSocket(url.toString(), collaborationProtocol);
      let replayRequired = false;
      socket = connection;
      connection.addEventListener('open', () => {
        if (stopped || connection !== socket) return;
        channel.connected = true;
        attempt = 0;
        // REST refresh closes the initial load/reconnect race and recovers non-run views.
        for (const current of channel.listeners) syncSubscriber(current);
      });
      connection.addEventListener('message', (message) => {
        if (
          stopped ||
          replayRequired ||
          connection !== socket ||
          getActiveTenantScope() !== tenantScope
        )
          return;
        let event: unknown;
        try {
          event = JSON.parse(String(message.data));
        } catch {
          return;
        }
        if (!isCollaborationEvent(event, collaborationId) || event.sequence <= channel.cursor)
          return;
        let delivered = true;
        for (const current of channel.listeners) {
          if (event.sequence <= current.cursor) continue;
          try {
            current.onEvent(event);
            current.cursor = event.sequence;
          } catch {
            delivered = false;
          }
        }
        if (delivered) channel.cursor = event.sequence;
        else {
          replayRequired = true;
          connection.close(1011, 'replay undelivered workspace event');
        }
      });
      connection.addEventListener('close', (event) => {
        if (connection !== socket) return;
        socket = undefined;
        channel.connected = false;
        if (stopped) return;
        if (event.code === 1008) {
          for (const current of channel.listeners) syncSubscriber(current);
          return;
        }
        timer = setTimeout(connect, Math.min(10_000, 250 * 2 ** Math.min(attempt++, 5)));
      });
    };
    channel.stop = () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      socket?.close(1000, 'collaboration subscription closed');
    };
    connect();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    channel.listeners.delete(listener);
    if (channel.listeners.size) return;
    channel.stop();
    subscriptions.delete(key);
  };
}
