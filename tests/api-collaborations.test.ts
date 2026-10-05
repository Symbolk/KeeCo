import { afterEach, describe, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { buildApp } from '../apps/api/src/app.js';

/**
 * US11 slice (a) retired the in-memory outer aggregate behind the v1 REST
 * family: every handle now resolves through the session-backed compat layer,
 * which needs the unified Session store (PostgreSQL). This no-database suite
 * pins the honest boundary — the whole surface refuses with the bounded 503
 * instead of resurrecting the aggregate, and no path answers as if it had
 * served collaboration facts.
 *
 * The LIVE translated contract (create mints one Session, the idempotency
 * ladder, readonly 410s, the event tail + SSE stream) lives in the PG twin
 * `tests/api-collaborations.pg.test.ts`, executed in the unified verification
 * phase (US14).
 */

const config = () => configSchema.parse({ logging: { level: 'silent' } });
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const READ_PATHS = [
  '/api/v1/collaborations',
  '/api/v1/collaborations/colb_missing00',
  '/api/v1/collaborations/colb_missing00/participants',
  '/api/v1/collaborations/colb_missing00/messages',
  '/api/v1/collaborations/colb_missing00/events',
  '/api/v1/collaborations/colb_missing00/runs',
  '/api/v1/collaborations/colb_missing00/runs/run_missing0'
] as const;

const WRITE_PATHS = [
  {
    method: 'POST' as const,
    url: '/api/v1/collaborations',
    payload: { kind: 'group', purpose: 'general', title: 'x', ownerId: 'user-1' }
  },
  {
    method: 'POST' as const,
    url: '/api/v1/collaborations/colb_missing00/participants',
    payload: {
      principalType: 'human',
      principalId: 'user-2',
      role: 'contributor',
      scope: 'collaboration',
      actorType: 'human',
      actorId: 'user-1'
    }
  },
  {
    method: 'POST' as const,
    url: '/api/v1/collaborations/colb_missing00/messages',
    payload: { type: 'text', authorType: 'human', authorId: 'user-1', content: 'hi' }
  },
  {
    method: 'POST' as const,
    url: '/api/v1/collaborations/colb_missing00/messages/msg_missing0/withdraw',
    payload: {}
  },
  {
    method: 'POST' as const,
    url: '/api/v1/collaborations/colb_missing00/runs',
    payload: { requestKey: 'no-db-1', prompt: 'hello' }
  },
  {
    method: 'POST' as const,
    url: '/api/v1/collaborations/colb_missing00/runs/run_missing0/command',
    payload: { command: 'cancel' }
  },
  {
    method: 'POST' as const,
    url: '/api/v1/collaborations/colb_missing00/runs/run_missing0/ask',
    payload: { question: 'which?' }
  },
  {
    method: 'POST' as const,
    url: '/api/v1/collaborations/colb_missing00/runs/run_missing0/input',
    payload: { authorId: 'user-1', answer: 'that one' }
  }
] as const;

describe('collaboration v1 REST honest boundary (no database)', () => {
  it('every read path refuses with the bounded 503, never a fabricated surface', async () => {
    const built = await buildApp(config());
    cleanup.push(() => built.app.close());
    for (const url of READ_PATHS) {
      const response = await built.app.inject({ url });
      expect(response.statusCode, `${url} ${response.body}`).toBe(503);
      expect(response.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');
    }
  });

  it('every write path refuses the same way — no lane falls back to the aggregate', async () => {
    const built = await buildApp(config());
    cleanup.push(() => built.app.close());
    for (const lane of WRITE_PATHS) {
      const response = await built.app.inject({
        method: lane.method,
        url: lane.url,
        payload: lane.payload
      });
      expect(response.statusCode, `${lane.url} ${response.body}`).toBe(503);
      expect(response.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');
    }
  });

  it('the session-binding lane demands a principal before availability', async () => {
    const built = await buildApp(config());
    cleanup.push(() => built.app.close());
    // With no identity wired there is no principal and no global guard: the
    // lane's OWN check answers the honest 401 (auth precedes availability on
    // the binding face) — it never fabricates a binding either way.
    const response = await built.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations/colb_missing00/session-binding',
      payload: { sessionId: 'session-x' }
    });
    expect(response.statusCode, response.body).toBe(401);
    expect(response.json().error.code).toBe('AUTHENTICATION_REQUIRED');
  });

  it('the SSE tail holds no stream slot when the surface is absent', async () => {
    const built = await buildApp(config());
    cleanup.push(() => built.app.close());
    const response = await built.app.inject({
      url: '/api/v1/collaborations/colb_missing00/events/stream'
    });
    expect(response.statusCode, response.body).toBe(503);
    expect(response.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');
    // The refusal is immediate — the bounded rejection must not park the
    // connection in the stream registry (a leaked slot would 503 STREAM_LIMIT
    // real streams once the surface returns).
    const again = await built.app.inject({
      url: '/api/v1/collaborations/colb_missing00/events/stream'
    });
    expect(again.statusCode).toBe(503);
    expect(again.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');
  });
});
