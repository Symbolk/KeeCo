import { afterEach, describe, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { buildApp } from '../apps/api/src/app.js';

/** The retired endpoints must stay absent on a host without a database. */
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
  it('every anonymous read path returns a route miss', async () => {
    const built = await buildApp(config());
    cleanup.push(() => built.app.close());
    for (const url of READ_PATHS) {
      const response = await built.app.inject({ url });
      expect(response.statusCode, `${url} ${response.body}`).toBe(404);
      expect(response.json().error.code).toBe('NOT_FOUND');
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
      expect(response.statusCode, `${lane.url} ${response.body}`).toBe(404);
      expect(response.json().error.code).toBe('NOT_FOUND');
    }
  });

  it('does not expose a legacy session-binding endpoint', async () => {
    const built = await buildApp(config());
    cleanup.push(() => built.app.close());
    const response = await built.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations/colb_missing00/session-binding',
      payload: { sessionId: 'session-x' }
    });
    expect(response.statusCode, response.body).toBe(404);
    expect(response.json().error.code).toBe('NOT_FOUND');
  });

  it('the SSE tail holds no stream slot when the surface is absent', async () => {
    const built = await buildApp(config());
    cleanup.push(() => built.app.close());
    const response = await built.app.inject({
      url: '/api/v1/collaborations/colb_missing00/events/stream'
    });
    expect(response.statusCode, response.body).toBe(404);
    expect(response.json().error.code).toBe('NOT_FOUND');
    expect(response.headers['content-type']).not.toContain('text/event-stream');
    const again = await built.app.inject({
      url: '/api/v1/collaborations/colb_missing00/events/stream'
    });
    expect(again.statusCode).toBe(404);
    expect(again.json().error.code).toBe('NOT_FOUND');
  });
});
