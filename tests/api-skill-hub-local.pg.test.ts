import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { PgSkillHubStore, type HubAcquisitionRecord } from '@keeco/skills';
import { buildApp } from '../apps/api/src/app.js';
import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

// Actual composition-root wiring over an isolated schema. The stored receipt
// below is a controlled test fixture, not proof of a remote Hub installation.
describePg('local Skill Hub records without configured remote sources', () => {
  it('preserves installed pins, acquisition history and use facts independently of discovery', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const database = {
      ...fileConfig.database,
      schema: 'skill_hub_local_' + randomBytes(8).toString('hex')
    };
    const setup = createPool(database, () => {});
    cleanup.push(async () => {
      try {
        await setup.query('DROP SCHEMA "' + database.schema + '" CASCADE');
      } finally {
        await setup.end();
      }
    });
    await migrate(setup, resolve('migrations'), database.schema);
    const identityStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: identityStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    const admin = await identity.createUser({
      email: 'local-hub-test@example.com',
      displayName: 'Local Hub Test',
      password: 'local-hub-test-password',
      roles: ['system_admin']
    });
    await mirrorDirectorySubjects(database, identityStore, 'local');
    const blobDir = mkdtempSync(join(tmpdir(), 'keeco-hub-local-'));
    cleanup.push(async () => rmSync(blobDir, { recursive: true, force: true }));
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database,
      artifacts: { directory: blobDir }
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    const login = await identity.login({
      email: admin.email,
      password: 'local-hub-test-password',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const headers = { cookie: `${config.identity.cookieName}=${login.sessionToken}` };
    const read = (url: string) => built.app.inject({ url, headers });
    const post = (url: string, payload: object) =>
      built.app.inject({ method: 'POST', url, headers, payload });
    expect((await built.app.inject({ url: '/api/v1/skills/hub/installed' })).statusCode).toBe(401);
    const sources = await read('/api/v1/skills/hub/sources');
    expect(sources.statusCode).toBe(404);
    expect(sources.json().error.code).toBe('hub_source_not_configured');
    const empty = await read('/api/v1/skills/hub/installed');
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ data: [] });

    const skill = await post('/api/v1/skill', {
      key: 'local-hub-test',
      name: 'Local test skill',
      description: 'Controlled fixture'
    });
    expect(skill.statusCode).toBe(201);
    const skillId = skill.json().id as string;
    const publish = (instructionTemplate: string) =>
      post(`/api/v1/skill/revisions?id=${skillId}`, {
        manifest: {
          instructionTemplate,
          inputSchemaDigest: 'sha256:' + 'a'.repeat(64),
          outputSchemaDigest: 'sha256:' + 'a'.repeat(64),
          operations: ['test'],
          pluginKeys: []
        }
      });
    const first = await publish('First fixture instruction.');
    expect(first.statusCode).toBe(201);
    const revisionId = first.json().id as string;
    const now = new Date().toISOString();
    const receipt: HubAcquisitionRecord = {
      id: newEntityId(),
      token: newEntityId(),
      tenantId: 'local',
      actorUserId: admin.id,
      sourceKey: 'test-source',
      remoteAssetId: newEntityId(),
      publishSource: 'community',
      requestedVersion: '1.0.0',
      actualVersion: '1.0.0',
      archiveDigest: 'sha256:' + 'b'.repeat(64),
      manifestDigest: first.json().manifestDigest as string,
      entryContentDigest: null,
      sourceKind: 'archive',
      sourceUrl: null,
      finalUrl: null,
      fetchedAt: now,
      inspectionVersion: 1,
      findings: [],
      status: 'installed',
      failure: null,
      installable: true,
      localSkillId: skillId,
      localRevisionId: revisionId,
      publicationDigest: null,
      createdAt: now,
      updatedAt: now
    };
    const store = new PgSkillHubStore(setup);
    expect(await store.insertAcquisition(receipt)).toBe('created');
    const installed = await read('/api/v1/skills/hub/installed');
    expect(installed.statusCode).toBe(200);
    expect(installed.json().data[0]).toMatchObject({
      acquisitionId: receipt.id,
      skill: { id: skillId, name: 'Local test skill', status: 'active' },
      revisionId,
      revision: { id: revisionId, status: 'ready', revoked: false }
    });
    const history = await read(`/api/v1/skills/hub/acquisitions/${receipt.id}`);
    expect(history.statusCode).toBe(200);
    expect(history.json().data.status).toBe('installed');
    expect(
      (
        await post('/api/v1/skills/hub/use-facts', {
          skillId,
          revisionId,
          useKind: 'discovered'
        })
      ).statusCode
    ).toBe(201);
    const facts = await read(`/api/v1/skills/hub/use-facts?skillId=${skillId}`);
    expect(facts.statusCode).toBe(200);
    expect(facts.json().data).toHaveLength(1);
    expect(facts.json().data[0].useKind).toBe('discovered');
    expect((await publish('Newer fixture instruction.')).statusCode).toBe(201);
    expect((await read('/api/v1/skills/hub/installed')).json().data[0].revision).toEqual({
      id: revisionId,
      status: 'ready',
      revoked: false
    });
    expect(
      (
        await post(`/api/v1/skill/revisions/revocations?id=${revisionId}`, {
          reasonCode: 'test-revoke'
        })
      ).statusCode
    ).toBe(201);
    expect((await read('/api/v1/skills/hub/installed')).json().data[0].revision.revoked).toBe(true);
    expect((await store.getAcquisition('local', receipt.id))?.localRevisionId).toBe(revisionId);
  });
});
