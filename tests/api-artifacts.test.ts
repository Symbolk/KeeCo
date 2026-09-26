import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P13 batch 2 wiring: the artifact REST surface behind the session guard —
 * streaming upload with idempotency/digest headers, metadata list/get,
 * byte-exact streaming download, tombstone delete, and error-code mapping.
 * Domain semantics (refcounting, rollback, GC) live in
 * tests/artifacts.test.ts; this file proves the HTTP wiring.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('artifact wiring without a database', () => {
  it('leaves routes unregistered and reports the component disabled', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/v1/artifacts' })).statusCode).toBe(404);
    const status = (await built.app.inject({ url: '/api/v1/system' })).json() as {
      components: { id: string; state: string }[];
    };
    expect(status.components.find((c) => c.id === 'artifacts')?.state).toBe('disabled');
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('artifact wiring (PostgreSQL + filesystem blobs)', () => {
  async function appWithArtifacts(): Promise<{
    server: FastifyInstance;
    cookie: () => Promise<string>;
    blobDir: string;
  }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      await setup.query('DELETE FROM artifacts');
    } finally {
      await setup.end();
    }
    const blobDir = mkdtempSync(join(tmpdir(), 'lkd-artifacts-'));
    cleanup.push(async () => rmSync(blobDir, { recursive: true, force: true }));
    const participationStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: participationStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'member@example.com',
      displayName: 'Member',
      password: 'member-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database,
      artifacts: { directory: blobDir }
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    const cookie = async (): Promise<string> => {
      const login = await identity.login({
        email: 'member@example.com',
        password: 'member-password-1',
        ip: null,
        userAgent: null
      });
      if (!login.ok) throw new Error('test login failed');
      return `${config.identity.cookieName}=${login.sessionToken}`;
    };
    return { server: built.app, cookie, blobDir };
  }

  it('reports the component active and rejects anonymous callers with 401', async () => {
    const { server } = await appWithArtifacts();
    const status = (await server.inject({ url: '/api/v1/system' })).json() as {
      components: { id: string; state: string }[];
    };
    expect(status.components.find((c) => c.id === 'artifacts')?.state).toBe('active');
    for (const url of [
      '/api/v1/artifacts',
      '/api/v1/artifacts/art_x',
      '/api/v1/artifacts/art_x/content'
    ]) {
      expect((await server.inject({ url })).statusCode, url).toBe(401);
    }
  });

  it('uploads, lists, downloads byte-exact, and tombstones over HTTP', async () => {
    const { server, cookie } = await appWithArtifacts();
    const session = await cookie();
    const payload = Buffer.alloc(256 * 1024, 0);
    for (let i = 0; i < payload.length; i += 1) payload[i] = i % 251;
    const digest = `sha256:${createHash('sha256').update(payload).digest('hex')}`;

    const uploaded = await server.inject({
      method: 'POST',
      url: '/api/v1/artifacts',
      headers: {
        cookie: session,
        'content-type': 'application/octet-stream',
        'x-artifact-name': 'model-weights.bin',
        'x-artifact-media-type': 'application/x-weights',
        'x-idempotency-key': 'up-1',
        'x-expected-digest': digest
      },
      payload
    });
    expect(uploaded.statusCode).toBe(201);
    const record = uploaded.json() as {
      artifactId: string;
      digest: string;
      sizeBytes: number;
      status: string;
      blobKey?: string;
    };
    expect(record.digest).toBe(digest);
    expect(record.sizeBytes).toBe(payload.length);
    expect(record.status).toBe('available');
    expect(record.blobKey, 'blob key must never leak to the API').toBeUndefined();

    // Idempotent replay: same key + same digest returns the same row with 200.
    const replay = await server.inject({
      method: 'POST',
      url: '/api/v1/artifacts',
      headers: {
        cookie: session,
        'content-type': 'application/octet-stream',
        'x-artifact-name': 'model-weights.bin',
        'x-idempotency-key': 'up-1',
        'x-expected-digest': digest
      },
      payload
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { artifactId: string }).artifactId).toBe(record.artifactId);

    const listed = await server.inject({ url: '/api/v1/artifacts', headers: { cookie: session } });
    expect(listed.statusCode).toBe(200);
    const rows = (listed.json() as { data: { artifactId: string }[] }).data;
    expect(rows.some((row) => row.artifactId === record.artifactId)).toBe(true);

    const meta = await server.inject({
      url: `/api/v1/artifacts/${record.artifactId}`,
      headers: { cookie: session }
    });
    expect(meta.statusCode).toBe(200);
    expect((meta.json() as { name: string }).name).toBe('model-weights.bin');

    const content = await server.inject({
      url: `/api/v1/artifacts/${record.artifactId}/content`,
      headers: { cookie: session }
    });
    expect(content.statusCode).toBe(200);
    expect(content.headers['x-content-sha256']).toBe(digest);
    expect(content.headers['content-type']).toBe('application/x-weights');
    expect(Buffer.compare(content.rawPayload, payload)).toBe(0);

    const removed = await server.inject({
      method: 'DELETE',
      url: `/api/v1/artifacts/${record.artifactId}`,
      headers: { cookie: session }
    });
    expect(removed.statusCode).toBe(200);
    expect((removed.json() as { status: string }).status).toBe('deleted');

    const gone = await server.inject({
      url: `/api/v1/artifacts/${record.artifactId}/content`,
      headers: { cookie: session }
    });
    expect(gone.statusCode).toBe(410);
  });

  it('maps validation and digest failures to the contract status codes', async () => {
    const { server, cookie } = await appWithArtifacts();
    const session = await cookie();
    const payload = Buffer.from('artifact-bytes');

    const noName = await server.inject({
      method: 'POST',
      url: '/api/v1/artifacts',
      headers: { cookie: session, 'content-type': 'application/octet-stream' },
      payload
    });
    expect(noName.statusCode).toBe(400);
    expect((noName.json() as { error: { code: string } }).error.code).toBe('artifact_invalid');

    const badDigest = await server.inject({
      method: 'POST',
      url: '/api/v1/artifacts',
      headers: {
        cookie: session,
        'content-type': 'application/octet-stream',
        'x-artifact-name': 'wrong.bin',
        'x-expected-digest': `sha256:${'0'.repeat(64)}`
      },
      payload
    });
    expect(badDigest.statusCode).toBe(422);
    expect((badDigest.json() as { error: { code: string } }).error.code).toBe(
      'artifact_digest_mismatch'
    );

    const missing = await server.inject({
      url: '/api/v1/artifacts/art_missing',
      headers: { cookie: session }
    });
    expect(missing.statusCode).toBe(404);
    expect((missing.json() as { error: { code: string } }).error.code).toBe('artifact_not_found');
  });
});
