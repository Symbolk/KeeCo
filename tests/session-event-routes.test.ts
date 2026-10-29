import { deferred } from './helpers/resource-deferred.js';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import {
  createMemorySessionCore,
  InMemorySessionStore,
  SessionEventReader,
  SessionItemProjection,
  SessionPreviewHub
} from '@keeco/session';
import {
  registerSessionEventRoutes,
  type SessionEventRouteOptions
} from '../apps/api/src/session-events.js';

async function fixture(overrides: Partial<SessionEventRouteOptions> = {}, empty = false) {
  const store = new InMemorySessionStore(createMemorySessionCore());
  const scope = { tenantId: 'tenant-stream' };
  await store.createSession({
    ...scope,
    sessionId: 'stream-session',
    workspaceId: 'ws',
    ownerType: 'human',
    ownerId: 'owner',
    title: 'stream',
    now: new Date()
  });
  await store.addMembership({
    ...scope,
    sessionId: 'stream-session',
    principalType: 'human',
    principalId: 'viewer',
    role: 'viewer',
    historyGrant: true,
    now: new Date()
  });
  if (!empty) await store.appendEvents(scope, 'stream-session', [
    {
      eventId: 'hidden',
      type: 'private.notice',
      audience: 'owner',
      actor: { type: 'human', id: 'owner' },
      source: { kind: 'session', id: 'stream-session', eventId: 'hidden' },
      payload: { secret: 'hidden' },
      occurredAt: new Date()
    }
  ]);
  const reader = new SessionEventReader({ store });
  const app = Fastify();
  const hub = new SessionPreviewHub();
  registerSessionEventRoutes(app, {
    store,
    reader,
    projection: new SessionItemProjection({ store }),
    hub,
    resolveActor: () => ({ ...scope, userId: 'viewer' }),
    pollIntervalMs: 10,
    ...overrides
  });
  return { app, store, reader, scope, hub };
}

describe('Session event route read boundaries', () => {
  it('starts an empty JSON and SSE tail before event zero and delivers the first rename', async () => {
    const { app, store, scope } = await fixture({ heartbeatMs: 20 }, true);
    const abort = new AbortController();
    let reading: Promise<void> | undefined;
    let text = '';
    try {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });
      const path = `${address}/api/v1/sessions/stream-session/events`;
      const initial = await (await fetch(`${path}?from=head`)).json() as { cursor: string; events: unknown[] };
      expect(initial.events).toEqual([]);
      expect(JSON.parse(Buffer.from(initial.cursor, 'base64url').toString()).q).toBe(-1);
      const response = await fetch(`${path}?stream=1&from=head`, { signal: abort.signal });
      const stream = response.body!.getReader();
      reading = (async () => {
        try {
          for (;;) {
            const next = await stream.read();
            if (next.done) break;
            text += new TextDecoder().decode(next.value);
          }
        } catch { /* canceled by test */ }
      })();
      await vi.waitFor(() => expect(text).toContain('"heartbeat"'));
      await store.appendEvents(scope, 'stream-session', [{
        eventId: 'first-title', type: 'session.renamed',
        actor: { type: 'human', id: 'owner' },
        source: { kind: 'session', id: 'stream-session', eventId: 'first-title' },
        payload: { title: '首个事件标题', revision: 1 }, occurredAt: new Date()
      }]);
      await vi.waitFor(() => expect(text).toContain('首个事件标题'), { timeout: 2000 });
      const next = await (await fetch(`${path}?cursor=${encodeURIComponent(initial.cursor)}`)).json() as { events: { seq: string; type: string }[] };
      expect(next.events).toMatchObject([{ seq: '0', type: 'session.renamed' }]);
    } finally {
      abort.abort();
      await reading;
      await app.close();
    }
  });

  it('coalesces thousands of previews while permission checking is pending', async () => {
    const gate = deferred<boolean>();
    const { app, hub } = await fixture({ previewVisible: () => gate.promise });
    const abort = new AbortController();
    let text = '';
    try {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });
      const response = await fetch(`${address}/api/v1/sessions/stream-session/events?stream=1`, {
        signal: abort.signal
      });
      const stream = response.body!.getReader();
      const reading = (async () => {
        try {
          for (;;) {
            const next = await stream.read();
            if (next.done) break;
            text += new TextDecoder().decode(next.value);
          }
        } catch {
          /* canceled by test */
        }
      })();
      for (let chunkIndex = 0; chunkIndex < 1000; chunkIndex++)
        hub.publish({
          sessionId: 'stream-session',
          runId: 'r1',
          itemId: 'message:r1:x',
          attemptId: 'a1',
          streamEpoch: 'e1',
          chunkIndex,
          delta: 'chunk'
        });
      gate.resolve(true);
      await new Promise((resolve) => setTimeout(resolve, 100));
      abort.abort();
      await reading;
      expect((text.match(/"kind":"preview"/g) ?? []).length).toBe(2);
      expect(text).toContain('"chunkIndex":999');
    } finally {
      gate.resolve(false);
      abort.abort();
      await app.close();
    }
  });
  it('returns structured activity facts from authorized incremental item reads', async () => {
    const { app, store, scope } = await fixture();
    const append = async (status: string, output: unknown) =>
      store.appendEvents(scope, 'stream-session', [
        {
          eventId: `call-${status}`,
          type: 'call.updated',
          itemId: 'call:c1',
          actor: { type: 'service', id: 'test' },
          source: { kind: 'run', id: 'r1', eventId: `call-${status}` },
          payload: {
            tool: 'text.normalize',
            status,
            detail: JSON.stringify({ parameters: { text: ' hello ' }, output })
          },
          occurredAt: new Date()
        }
      ]);
    try {
      await append('running', null);
      const first = await app.inject('/api/v1/sessions/stream-session/items');
      expect(first.statusCode).toBe(200);
      expect(first.json().items[0].payload.activity).toMatchObject({
        action: 'normalize',
        target: 'hello'
      });
      expect(first.json().items[0].payload.runId).toBe('r1');
      await append('succeeded', { text: 'hello' });
      const next = await app.inject(
        `/api/v1/sessions/stream-session/items?after=${first.json().through}`
      );
      expect(next.json().items).toHaveLength(1);
      expect(next.json().items[0].payload.activity.result).toBe('hello');
      expect(next.json().items[0].revision).toBeGreaterThan(first.json().items[0].revision);
    } finally {
      await app.close();
    }
  });

  it('refuses a page when membership is revoked during its read', async () => {
    const { app, store, reader, scope } = await fixture();
    const original = reader.pageWithReason.bind(reader);
    vi.spyOn(reader, 'pageWithReason').mockImplementation(async (...args) => {
      const page = await original(...args);
      await store.removeMembership(scope, 'stream-session', 'human', 'viewer', new Date());
      return page;
    });
    try {
      const response = await app.inject('/api/v1/sessions/stream-session/events');
      expect(response.statusCode).toBe(403);
      expect(response.body).not.toContain('hidden');
    } finally {
      await app.close();
    }
  });

  it('advances the SSE cursor past filtered events even when no visible events are emitted', async () => {
    const { app, store, reader, scope } = await fixture();
    const original = reader.pageWithReason.bind(reader);
    let finish!: () => void;
    const polled = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const cursors: Array<string | undefined> = [];
    vi.spyOn(reader, 'pageWithReason').mockImplementation(async (...args) => {
      cursors.push(args[3]?.cursor);
      const result = await original(...args);
      if (cursors.length >= 2) finish();
      return result;
    });
    const abort = new AbortController();
    try {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });
      const response = await fetch(`${address}/api/v1/sessions/stream-session/events?stream=1`, {
        signal: abort.signal
      });
      expect(response.status).toBe(200);
      await vi.waitFor(() => expect(cursors.length).toBe(1));
      const oldHead = await store.eventHead(scope, 'stream-session');
      await store.appendEvents(scope, 'stream-session', [
        {
          eventId: 'next-hidden',
          type: 'private.notice',
          audience: 'owner',
          actor: { type: 'human', id: 'owner' },
          source: { kind: 'session', id: 'stream-session', eventId: 'next-hidden' },
          payload: {},
          occurredAt: new Date()
        }
      ]);
      await polled;
      expect(cursors[1]).toBeDefined();
      const decoded = JSON.parse(Buffer.from(cursors[1]!, 'base64url').toString());
      expect(decoded.q).toBe(oldHead);
    } finally {
      abort.abort();
      await app.close();
    }
  });

  it('skips idle projection reads but still closes an idle stream promptly on revocation', async () => {
    const { app, store, reader, scope } = await fixture();
    const pages = vi.spyOn(reader, 'pageWithReason');
    const memberships = vi.spyOn(store, 'listMemberships');
    const abort = new AbortController();
    try {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });
      const response = await fetch(`${address}/api/v1/sessions/stream-session/events?stream=1`, {
        signal: abort.signal
      });
      await vi.waitFor(() => expect(memberships.mock.calls.length).toBeGreaterThan(5));
      expect(pages).toHaveBeenCalledTimes(1);
      await store.removeMembership(scope, 'stream-session', 'human', 'viewer', new Date());
      const body = response.body!.getReader();
      await expect(body.read()).resolves.toMatchObject({ done: true });
    } finally {
      abort.abort();
      await app.close();
    }
  });

  it('continues a backlog beyond one drain batch without waiting for idle repair', async () => {
    const { app, store, reader, scope } = await fixture();
    await store.appendEvents(
      scope,
      'stream-session',
      Array.from({ length: 2100 }, (_, index) => ({
        eventId: `backlog-${index}`,
        type: 'public.notice',
        audience: 'members' as const,
        actor: { type: 'human' as const, id: 'owner' },
        source: { kind: 'session' as const, id: 'stream-session', eventId: `backlog-${index}` },
        payload: {},
        occurredAt: new Date()
      }))
    );
    const pages = vi.spyOn(reader, 'pageWithReason');
    const abort = new AbortController();
    try {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });
      await fetch(`${address}/api/v1/sessions/stream-session/events?stream=1`, {
        signal: abort.signal
      });
      await vi.waitFor(() => expect(pages.mock.calls.length).toBeGreaterThan(20), {
        timeout: 3000
      });
    } finally {
      abort.abort();
      await app.close();
    }
  });

  it('starts a fresh page stream at the event head instead of replaying the whole log', async () => {
    const { app, store, reader, scope } = await fixture();
    await store.appendEvents(scope, 'stream-session', [
      {
        eventId: 'old-visible',
        type: 'call.updated',
        itemId: 'call:old',
        actor: { type: 'service', id: 'test' },
        source: { kind: 'run', id: 'r1', eventId: 'old-visible' },
        payload: { tool: 'web.search', status: 'succeeded' },
        occurredAt: new Date()
      }
    ]);
    const head = await store.eventHead(scope, 'stream-session');
    const original = reader.pageWithReason.bind(reader);
    let finish!: () => void;
    const polled = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const cursors: Array<string | undefined> = [];
    vi.spyOn(reader, 'pageWithReason').mockImplementation(async (...args) => {
      cursors.push(args[3]?.cursor);
      const result = await original(...args);
      finish();
      return result;
    });
    const abort = new AbortController();
    try {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });
      const response = await fetch(
        `${address}/api/v1/sessions/stream-session/events?stream=1&from=head`,
        { signal: abort.signal }
      );
      expect(response.status).toBe(200);
      await polled;
      expect(cursors[0]).toBeDefined();
      const decoded = JSON.parse(Buffer.from(cursors[0]!, 'base64url').toString());
      expect(decoded.q).toBe(head);
    } finally {
      abort.abort();
      await app.close();
    }
  });
});
