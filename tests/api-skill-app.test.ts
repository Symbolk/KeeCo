import { accountWorld } from './helpers/account-world.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';

import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';

import { buildApp } from '../apps/api/src/app.js';

/**
 * Skill surface — the unified /api/v1 convention: CRUD round trip, revision
 * publish + revoke, asset upload metadata, private draft, and the legacy
 * self-surface aliases serving identical behavior. Writes gate
 * workspace.content.manage; reads gate workspace.access; the draft is any
 * authenticated user's own.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('skill wiring without a database', () => {
  it('leaves the surface unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const [method, url] of [
      ['GET', '/api/v1/skill'],
      ['POST', '/api/v1/skill'],
      ['GET', '/api/self/v1/skill']
    ] as const) {
      expect((await built.app.inject({ method, url })).statusCode).toBe(404);
    }
  });
});

const databaseConfig = resolve(
  process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'
);
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('skill surface (PostgreSQL + session identity)', () => {
  it('serves the full lifecycle on the unified path and self aliases', async () => {
    const { app, config, identity, accounts } = await accountWorld(cleanup, 'skill_surface');
    const runId = randomBytes(4).toString('hex');
    await identity.createUser({
      email: `skill-${runId}@example.com`,
      displayName: 'Skill Admin',
      password: 'skill-password-1',
      roles: ['system_admin']
    });
    const login = await accounts.login({
      email: `skill-${runId}@example.com`,
      password: 'skill-password-1',
      ip: null,
      userAgent: null
    });
    if (!login) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.token}`;
    const call = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
      const response = await app.inject({
        method,
        url,
        headers: { cookie },
        ...(payload === undefined ? {} : { payload: payload as object })
      });
      const body = response.body ? (response.json() as Record<string, unknown>) : {};
      return { status: response.statusCode, body };
    };

    // unauthenticated → 401 (guard)
    const denied = await app.inject({ url: '/api/v1/skill' });
    expect(denied.statusCode).toBe(401);

    // list answers (the shared dev database carries prior runs' skills)
    const initial = await call('GET', '/api/v1/skill');
    expect(initial.status).toBe(200);
    expect(Array.isArray(initial.body['data'])).toBe(true);

    // create
    const key = `acc-skill-${runId}`;
    const created = await call('POST', '/api/v1/skill', {
      key,
      name: 'Acceptance Skill',
      description: 'live'
    });
    expect(created.status).toBe(201);
    const skillId = created.body['id'] as string;
    expect(created.body['key']).toBe(key);

    // detail + self alias
    const detail = await call('GET', `/api/v1/skill/detail?id=${skillId}`);
    expect(detail.status).toBe(200);
    expect(detail.body['name']).toBe('Acceptance Skill');
    const alias = await call('GET', `/api/self/v1/skill/detail?id=${skillId}`);
    expect(alias.status).toBe(200);
    expect(alias.body['id']).toBe(skillId);

    // revision publish + read
    const revision = await call('POST', `/api/v1/skill/revisions?id=${skillId}`, {
      manifest: {
        instructionTemplate: 'Acceptance skill instruction.',
        inputSchemaDigest: 'sha256:' + 'a'.repeat(64),
        outputSchemaDigest: 'sha256:' + 'a'.repeat(64),
        operations: ['acc-op'],
        pluginKeys: []
      }
    });
    expect(revision.status).toBe(201);
    const revisionId = revision.body['id'] as string;
    const revisionDetail = await call('GET', `/api/v1/skill/revisions/detail?id=${revisionId}`);
    expect(revisionDetail.status).toBe(200);
    expect(revisionDetail.body['revisionNumber']).toBe(1);

    // revoke
    const revoked = await call('POST', `/api/v1/skill/revisions/revocations?id=${revisionId}`, {
      reasonCode: 'acceptance-test'
    });
    expect(revoked.status).toBe(201);
    expect(revoked.body['reasonCode']).toBe('acceptance-test');

    // asset upload (metadata) + read
    const asset = await app.inject({
      method: 'POST',
      url: '/api/v1/skill/assets',
      headers: { cookie, 'content-type': 'text/markdown' },
      payload: '# acceptance skill instruction'
    });
    expect(asset.statusCode).toBe(201);
    const assetBody = asset.json() as Record<string, unknown>;
    expect(String(assetBody['contentDigest'])).toMatch(/^sha256:[0-9a-f]{64}$/);
    const assetRead = await call(
      'GET',
      `/api/v1/skill/assets/detail?digest=${assetBody['contentDigest']}`
    );
    expect(assetRead.status).toBe(200);

    // draft round trip
    const draftPut = await call('POST', '/api/v1/skill/draft', {
      skillId,
      sourceRef: `experience:acc-${runId}`,
      sourceDigest: `sha256:${'a'.repeat(64)}`,
      content: 'draft content'
    });
    expect(draftPut.status).toBe(200);
    expect(draftPut.body['content']).toBe('draft content');
    const draftGet = await call('GET', `/api/v1/skill/draft?skillId=${skillId}`);
    expect(draftGet.status).toBe(200);
    expect(draftGet.body['content']).toBe('draft content');
    const draftSelf = await call('GET', `/api/self/v1/skill/draft?skillId=${skillId}`);
    expect(draftSelf.status).toBe(200);

    // delete
    const removed = await call('POST', `/api/v1/skill/delete?id=${skillId}`);
    expect(removed.status).toBe(204);
    const archived = await call('GET', `/api/v1/skill/detail?id=${skillId}`);
    expect(archived.status).toBe(200);
    expect(archived.body['status']).toBe('archived');
  });
});
