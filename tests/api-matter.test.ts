import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { MatterService, type MatterActor } from '@keeco/matter';
import { buildApp } from '../apps/api/src/app.js';
import { registerMatterRoutes } from '../apps/api/src/matter.js';
import { InMemoryMatterStore } from './matter-fakes.js';

/**
 * P16 batch 6/7a wiring: the Matter (协作事项) REST surface — legacy wire
 * shapes consumed by mattersApi in src/client/shared/api, the error-envelope
 * status mapping, and (when .local/test-database.yaml exists) the PostgreSQL
 * repository end to end behind the session guard. Service/store semantics
 * live in tests/matter.test.ts.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const ACTOR: MatterActor = { tenantId: 't-1', userId: 'usr-owner' };
const PEER: MatterActor = { tenantId: 't-1', userId: 'usr-peer' };

let sequence = 0;
const ids = (prefix: string): string => `${prefix}-${(++sequence).toString().padStart(4, '0')}`;
const now = (): Date => new Date();

async function makeRest(
  store = new InMemoryMatterStore(),
  actor: MatterActor = ACTOR
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  registerMatterRoutes(app, {
    service: new MatterService({ store, ids, now, workspaceId: 'wsp-1' }),
    resolveActor: () => actor
  });
  cleanup.push(() => app.close());
  await app.ready();
  return app;
}

async function createViaApi(app: FastifyInstance, title = '季度复盘'): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/self/v1/matters',
    payload: { title }
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json().matterId as string;
}

describe('matter REST wiring (in-memory store)', () => {
  it('POST /api/self/v1/matters creates with legacy defaults and wire shape', async () => {
    const app = await makeRest();
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matters',
      payload: { title: '季度复盘', description: '  Q3  ' }
    });
    expect(response.statusCode, response.body).toBe(201);
    const body = response.json();
    expect(body).toMatchObject({
      kind: 'general',
      title: '季度复盘',
      description: 'Q3',
      closurePolicyRef: 'closure:manual-review',
      state: 'active',
      factRevision: 1,
      rowVersion: 1,
      accountableOwner: { type: 'human', id: ACTOR.userId },
      businessObjectRefs: [],
      policyRefs: []
    });
    expect(typeof body.matterId).toBe('string');
    expect(typeof body.createdAt).toBe('string');
    const invalid = await app.inject({ method: 'POST', url: '/api/self/v1/matters', payload: {} });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('matter_invalid');
    expect(typeof invalid.json().error.requestId).toBe('string');
  });

  it('GET /api/self/v1/matters returns the board page wire shape', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    const response = await app.inject({ url: '/api/self/v1/matters?limit=10' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.nextCursor).toBe('');
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      matterId,
      state: 'active',
      ownerDisplayName: ACTOR.userId,
      workspace: { priority: 'normal', external: false, tags: [], dueAt: null, stages: [] },
      aggregates: { memberCount: 1, discussionCount: 0 }
    });
    const junk = await app.inject({ url: '/api/self/v1/matters?limit=-3' });
    expect(junk.statusCode).toBe(400);
    expect(junk.json().error.code).toBe('matter_invalid');
  });

  it('GET /api/self/v1/matter serves the summary; unknown ids are 404', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    const response = await app.inject({ url: `/api/self/v1/matter?matterId=${matterId}` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ matterId, state: 'active' });
    const missing = await app.inject({ url: '/api/self/v1/matter?matterId=matter-nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('resource_not_found');
    const blank = await app.inject({ url: '/api/self/v1/matter' });
    expect(blank.statusCode).toBe(400);
  });

  it('POST /api/self/v1/matter/update and /complete enforce the lifecycle', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    const updated = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/update',
      payload: { matterId, expectedRowVersion: 1, title: '新标题', state: 'blocked' }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ title: '新标题', state: 'blocked', rowVersion: 2 });
    // active matters cannot jump straight to completed through update.
    const illegal = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/update',
      payload: { matterId, expectedRowVersion: 2, state: 'completed' }
    });
    expect(illegal.statusCode).toBe(400);
    expect(illegal.json().error.code).toBe('matter_invalid');
    const completed = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/complete',
      payload: { matterId, expectedRowVersion: 2, summary: '验收通过', evidenceRefs: [] }
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json().state).toBe('completed');
    // A completed matter is locked.
    const locked = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/update',
      payload: { matterId, expectedRowVersion: 3, title: 'x' }
    });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error.code).toBe('matter_conflict');
    // Completing without a summary is invalid.
    const other = await createViaApi(app, '另一件');
    const noSummary = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/complete',
      payload: { matterId: other, expectedRowVersion: 1, summary: '  ' }
    });
    expect(noSummary.statusCode).toBe(400);
  });

  it('workspace updates merge patches and map CAS conflicts to 409', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    const updated = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-workspace/update',
      payload: {
        matterId,
        expectedRowVersion: 1,
        priority: 'urgent',
        tags: ['VIP'],
        stages: [{ key: 's1', label: '收集', state: 'active' }],
        stageKey: 's1'
      }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      matterId,
      rowVersion: 2,
      workspace: { priority: 'urgent', tags: ['VIP'], stageKey: 's1' }
    });
    const conflict = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-workspace/update',
      payload: { matterId, expectedRowVersion: 1, priority: 'low' }
    });
    expect(conflict.statusCode).toBe(409);
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-workspace/update',
      payload: { matterId, expectedRowVersion: 2, priority: 'bogus' }
    });
    expect(invalid.statusCode).toBe(400);
    const stats = await app.inject({ url: '/api/self/v1/matter-stats' });
    expect(stats.statusCode).toBe(200);
    expect(stats.json()).toEqual({
      needsAction: 0,
      inProgress: 1,
      waiting: 0,
      completedRecent: 0
    });
  });

  it('memory reads and CAS updates map conflicts and forbidden edits', async () => {
    const store = new InMemoryMatterStore();
    const app = await makeRest(store);
    const matterId = await createViaApi(app);
    const initial = await app.inject({ url: `/api/self/v1/matter-memory?matterId=${matterId}` });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({ matterId, revision: 0, text: '', canEdit: true });
    const saved = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-memory/update',
      payload: { matterId, text: '关键上下文', expectedRevision: 0 }
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ revision: 1, updatedBy: ACTOR.userId });
    const conflict = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-memory/update',
      payload: { matterId, text: '并发', expectedRevision: 0 }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('matter_conflict');
    // An observer may read but not edit → 403.
    await store.addMember(
      ACTOR,
      {
        matterId,
        principal: { type: 'human', id: PEER.userId },
        role: 'observer',
        status: 'active',
        addedBy: { type: 'human', id: ACTOR.userId },
        joinedAt: now(),
        leftAt: null,
        rowVersion: 1
      },
      {
        id: 'evt-x',
        matterId,
        type: 'matter.member_added',
        sequence: 0,
        actor: { type: 'human', id: ACTOR.userId },
        payload: '{}',
        createdAt: now()
      }
    );
    const peerApp = await makeRest(store, PEER);
    const forbidden = await peerApp.inject({
      method: 'POST',
      url: '/api/self/v1/matter-memory/update',
      payload: { matterId, text: 'peer', expectedRevision: 1 }
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().error.code).toBe('matter_memory_edit_forbidden');
  });

  it('events translate legacy case.* types to matter.* and page by sequence', async () => {
    const store = new InMemoryMatterStore();
    const app = await makeRest(store);
    const matterId = await createViaApi(app);
    store.eventsByMatter.get(matterId)!.push({
      id: 'evt-legacy',
      matterId,
      type: 'case.note_added',
      sequence: 2,
      actor: { type: 'human', id: ACTOR.userId },
      payload: '{"note":"旧事件"}',
      createdAt: now()
    });
    const response = await app.inject({ url: `/api/self/v1/matter-events?matterId=${matterId}` });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data).toHaveLength(2);
    expect(body.data[0]).toMatchObject({ type: 'matter.created', sequence: 1 });
    expect(body.data[1]).toMatchObject({
      type: 'matter.note_added',
      sequence: 2,
      payload: { note: '旧事件' }
    });
    const after = await app.inject({
      url: `/api/self/v1/matter-events?matterId=${matterId}&after=1`
    });
    expect(after.json().data).toHaveLength(1);
  });

  it('member add/list/remove follow the legacy wire and conflict rules', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    const added = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-members',
      payload: { matterId, principalId: PEER.userId, role: 'contributor' }
    });
    expect(added.statusCode).toBe(201);
    expect(added.json()).toMatchObject({
      matterId,
      principal: { type: 'human', id: PEER.userId },
      role: 'contributor',
      status: 'active'
    });
    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-members',
      payload: { matterId, principalId: PEER.userId, role: 'reviewer' }
    });
    expect(duplicate.statusCode).toBe(409);
    const list = await app.inject({ url: `/api/self/v1/matter-members?matterId=${matterId}` });
    expect(list.json().data).toHaveLength(2);
    const removed = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-members/remove',
      payload: { matterId, principalId: PEER.userId }
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().status).toBe('removed');
    expect(removed.json().leftAt).not.toBeNull();
  });

  it('capture is idempotent per request key and maps conflicts', async () => {
    const store = new InMemoryMatterStore();
    store.joinCollaboration('colb-1', ACTOR.userId);
    const app = await makeRest(store);
    const payload = { requestKey: 'req-1', collaborationId: 'colb-1', title: '捕获', memory: 'm' };
    const first = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matters/capture',
      payload
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ goalOutcome: 'pending' });
    const replay = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matters/capture',
      payload
    });
    expect(replay.json().matter.matterId).toBe(first.json().matter.matterId);
    const conflict = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matters/capture',
      payload: { ...payload, title: '改动' }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('matter_capture_request_conflict');
    const goalAttached = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matters/capture',
      payload: {
        ...payload,
        requestKey: 'req-2',
        goal: { goalId: 'g', runId: 'r', checkpointVersion: 1 }
      }
    });
    expect(goalAttached.statusCode).toBe(503);
    expect(goalAttached.json().error.code).toBe('matter_unavailable');
    const stranger = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matters/capture',
      payload: { ...payload, requestKey: 'req-3', collaborationId: 'colb-nope' }
    });
    expect(stranger.statusCode).toBe(404);
  });

  it('the collaboration entry opens once and binds the matter', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    const entry = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/collaboration',
      payload: { matterId }
    });
    expect(entry.statusCode).toBe(200);
    const body = entry.json();
    expect(body.created).toBe(true);
    expect(typeof body.collaborationId).toBe('string');
    expect(body.matter.matterId).toBe(matterId);
    const reopened = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/collaboration',
      payload: { matterId }
    });
    expect(reopened.json()).toMatchObject({
      collaborationId: body.collaborationId,
      created: false
    });
  });

  it('collaboration bindings drive the context modes', async () => {
    const store = new InMemoryMatterStore();
    store.joinCollaboration('colb-7', ACTOR.userId);
    const app = await makeRest(store);
    const first = await createViaApi(app, '甲');
    const second = await createViaApi(app, '乙');
    const bound = await app.inject({
      method: 'POST',
      url: '/api/self/v1/collaboration-matter-bindings',
      payload: { collaborationId: 'colb-7', matterId: first }
    });
    expect(bound.statusCode).toBe(201);
    expect(bound.json()).toMatchObject({
      collaborationId: 'colb-7',
      matterId: first,
      createdBy: { type: 'human', id: ACTOR.userId }
    });
    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/self/v1/collaboration-matter-bindings',
      payload: { collaborationId: 'colb-7', matterId: first }
    });
    expect(duplicate.statusCode).toBe(409);
    await app.inject({
      method: 'POST',
      url: '/api/self/v1/collaboration-matter-bindings',
      payload: { collaborationId: 'colb-7', matterId: second }
    });
    const context = await app.inject({
      url: '/api/self/v1/collaboration-matter-context?collaborationId=colb-7'
    });
    expect(context.statusCode).toBe(200);
    expect(context.json()).toMatchObject({ collaborationId: 'colb-7', mode: 'multiple_matters' });
    expect(context.json().matters[0]).toHaveProperty('purposeReadiness');
    const unbound = await app.inject({
      method: 'POST',
      url: '/api/self/v1/collaboration-matter-bindings/remove',
      payload: { collaborationId: 'colb-7', matterId: second }
    });
    expect(unbound.statusCode).toBe(200);
    const after = await app.inject({
      url: '/api/self/v1/collaboration-matter-context?collaborationId=colb-7'
    });
    expect(after.json().mode).toBe('matter_selected');
  });

  it('documents stay an honest empty projection until the run authority lands', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    const response = await app.inject({
      url: `/api/self/v1/matter-documents?matterId=${matterId}`
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ data: [], unavailable: [] });
  });

  it('matter-facts record/confirm/list follow the legacy wire', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    const proposed = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts',
      payload: {
        matterId,
        kind: 'decision',
        key: 'release.plan',
        value: { value: '10/16' },
        summary: '发布日期 10/16',
        sourceRef: 'message-1'
      }
    });
    expect(proposed.statusCode).toBe(200);
    const proposal = proposed.json().data[0];
    expect(proposal).toMatchObject({
      matterId,
      kind: 'decision',
      key: 'release.plan',
      value: { value: '10/16' },
      validity: 'candidate',
      revision: 1,
      supersedes: '',
      recordedById: 'usr-owner'
    });
    expect(typeof proposal.factId).toBe('string');
    const confirmed = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts',
      payload: {
        matterId,
        kind: 'decision',
        key: 'release.plan',
        summary: '确认发布日期',
        sourceRef: 'message-2',
        confirm: true,
        supersedes: proposal.factId
      }
    });
    expect(confirmed.statusCode).toBe(200);
    const items = confirmed.json().data as {
      factId: string;
      validity: string;
      value: unknown;
    }[];
    expect(items.find((item) => item.factId === proposal.factId)!.validity).toBe('superseded');
    const decision = items.find((item) => item.factId !== proposal.factId)!;
    // Legacy: confirming a candidate by identity inherits its structured value.
    expect(decision).toMatchObject({
      validity: 'effective',
      revision: 2,
      value: { value: '10/16' }
    });
    const all = await app.inject({ url: `/api/self/v1/matter-facts?matterId=${matterId}` });
    expect(all.json().data).toHaveLength(2);
    const effective = await app.inject({
      url: `/api/self/v1/matter-facts?matterId=${matterId}&effective=true`
    });
    expect(effective.json().data).toHaveLength(1);
    expect(effective.json().data[0].validity).toBe('effective');
  });

  it('matter-facts map invalid commands and unknown matters to the envelope', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    const badKind = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts',
      payload: { matterId, kind: 'bogus', key: 'k', summary: 's', sourceRef: 'src' }
    });
    expect(badKind.statusCode).toBe(400);
    expect(badKind.json().error.code).toBe('matter_invalid');
    const missing = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts',
      payload: {
        matterId: 'matter-unknown',
        kind: 'decision',
        key: 'k',
        summary: 's',
        sourceRef: 'src'
      }
    });
    expect(missing.statusCode).toBe(404);
    // Legacy quirk: a blank matter id degrades to 503 matter_unavailable.
    const blank = await app.inject({
      url: '/api/self/v1/matter-facts?matterId='
    });
    expect(blank.statusCode).toBe(503);
  });

  it('evidence observations are atomic, idempotent and conflict on a changed body', async () => {
    const app = await makeRest();
    const matterId = await createViaApi(app);
    await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts',
      payload: {
        matterId,
        kind: 'decision',
        key: 'release.plan',
        value: {},
        summary: '发布计划',
        sourceRef: 'message-1',
        confirm: true
      }
    });
    const evidencePayload = {
      eventId: 'ev-rest-1',
      matterId,
      sourceRef: 'https://example.com/news',
      affectedKeys: ['release.plan']
    };
    const observed = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts/evidence',
      payload: evidencePayload
    });
    expect(observed.statusCode).toBe(200);
    expect(observed.json().data[0].validity).toBe('pending_verification');
    const replayed = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts/evidence',
      payload: evidencePayload
    });
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toEqual(observed.json());
    const conflicted = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts/evidence',
      payload: { ...evidencePayload, sourceRef: 'different-source' }
    });
    expect(conflicted.statusCode).toBe(409);
    expect(conflicted.json().error.code).toBe('matter_conflict');
    // The frontend never sends eventId; the legacy service rejects that.
    const missingEvent = await app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts/evidence',
      payload: { matterId, sourceRef: 'src', affectedKeys: ['release.plan'] }
    });
    expect(missingEvent.statusCode).toBe(400);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

async function isolatedMatterConfig() {
  const config = await loadConfig(databaseConfig);
  if (!config.database) throw new Error('Integration database is not configured');
  const schema = `matter_api_${randomBytes(8).toString('hex')}`;
  const database = { ...config.database, schema };
  cleanup.push(async () => {
    const pool = createPool(database, () => {});
    try {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  });
  return { ...config, database };
}

describePg('matter wiring (PostgreSQL + session identity)', () => {
  it('serves the full board lifecycle behind the session guard', async () => {
    const fileConfig = await isolatedMatterConfig();
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      // Legacy identities still require a live work context. Seed it here,
      // rather than depending on another test creating the shared tenant.
      await setup.query(
        "INSERT INTO identity_tenants (id, name, status, kind) VALUES ('local', 'Matter test', 'active', 'organization') ON CONFLICT DO NOTHING"
      );
    } finally {
      await setup.end();
    }
    const runId = randomBytes(4).toString('hex');
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    const owner = await identity.createUser({
      email: `matter-owner-${runId}@example.com`,
      displayName: 'Owner',
      password: 'member-password-1'
    });
    const peer = await identity.createUser({
      email: `matter-peer-${runId}@example.com`,
      displayName: 'Peer',
      password: 'member-password-1'
    });
    // Matter membership requires the principal in identity_users (legacy users
    // table gate); the in-memory test identity has no database rows, so seed
    // the two accounts directly.
    const seedPool = createPool(fileConfig.database, () => {});
    try {
      for (const user of [owner, peer]) {
        await seedPool.query(
          `INSERT INTO identity_users
             (id, tenant_id, email, display_name, status, roles, password_hash,
              password_change_required, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'active', '[]'::jsonb, 'x', false, $5, $5)
           ON CONFLICT DO NOTHING`,
          [user.id, 'local', user.email, user.displayName, new Date()]
        );
      }
    } finally {
      await seedPool.end();
    }
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    // The surface sits behind the session guard.
    expect((await built.app.inject({ url: '/api/self/v1/matters' })).statusCode).toBe(401);
    const login = await identity.login({
      email: `matter-owner-${runId}@example.com`,
      password: 'member-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;

    // Create → board list → summary.
    const created = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matters',
      headers: { cookie },
      payload: { title: `迁移验证 ${runId}`, description: 'PG 全链路' }
    });
    expect(created.statusCode, created.body).toBe(201);
    const matterId = created.json().matterId as string;
    const board = await built.app.inject({ url: '/api/self/v1/matters', headers: { cookie } });
    expect(board.statusCode).toBe(200);
    const mine = (board.json().data as { matterId: string }[]).filter(
      (item) => item.matterId === matterId
    );
    expect(mine).toHaveLength(1);
    const summary = await built.app.inject({
      url: `/api/self/v1/matter?matterId=${matterId}`,
      headers: { cookie }
    });
    // The display name resolves through identity_users; the in-memory test
    // identity has no database row, so the legacy fallback string appears.
    expect(summary.json()).toMatchObject({ matterId, state: 'active' });
    expect(typeof summary.json().ownerDisplayName).toBe('string');

    // Owner update → add the peer as contributor → peer can read.
    const updated = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/update',
      headers: { cookie },
      payload: { matterId, expectedRowVersion: 1, title: `迁移验证 ${runId} v2` }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().rowVersion).toBe(2);
    const added = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-members',
      headers: { cookie },
      payload: { matterId, principalId: peer.id, role: 'contributor' }
    });
    expect(added.statusCode).toBe(201);
    const peerLogin = await identity.login({
      email: `matter-peer-${runId}@example.com`,
      password: 'member-password-1',
      ip: null,
      userAgent: null
    });
    if (!peerLogin.ok) throw new Error('peer login failed');
    const peerCookie = `${config.identity.cookieName}=${peerLogin.sessionToken}`;
    expect(
      (
        await built.app.inject({
          url: `/api/self/v1/matter?matterId=${matterId}`,
          headers: { cookie: peerCookie }
        })
      ).statusCode
    ).toBe(200);

    // Memory CAS by the contributor, then a stale write conflicts.
    const saved = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-memory/update',
      headers: { cookie: peerCookie },
      payload: { matterId, text: '协作记忆', expectedRevision: 0 }
    });
    expect(saved.statusCode).toBe(200);
    const stale = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-memory/update',
      headers: { cookie },
      payload: { matterId, text: '旧版本', expectedRevision: 0 }
    });
    expect(stale.statusCode).toBe(409);

    // Workspace classification. Member/memory events advance the matter row
    // version (legacy appendMatterEvent), so re-read it first.
    const beforeWorkspace = (
      await built.app.inject({
        url: `/api/self/v1/matter?matterId=${matterId}`,
        headers: { cookie }
      })
    ).json().rowVersion as number;
    const workspace = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-workspace/update',
      headers: { cookie },
      payload: { matterId, expectedRowVersion: beforeWorkspace, priority: 'high', tags: ['迁移'] }
    });
    expect(workspace.statusCode).toBe(200);
    expect(workspace.json().workspace.priority).toBe('high');

    // Open the working conversation (entry collaboration + binding).
    const entry = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/collaboration',
      headers: { cookie },
      payload: { matterId }
    });
    expect(entry.statusCode).toBe(200);
    const collaborationId = entry.json().collaborationId as string;
    expect(entry.json().created).toBe(true);
    const reopened = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/collaboration',
      headers: { cookie },
      payload: { matterId }
    });
    expect(reopened.json()).toMatchObject({ collaborationId, created: false });

    // Capture from that collaboration is idempotent per request key.
    const capturePayload = {
      requestKey: `req-${runId}`,
      collaborationId,
      title: `捕获 ${runId}`,
      memory: '捕获记忆'
    };
    const captured = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matters/capture',
      headers: { cookie },
      payload: capturePayload
    });
    expect(captured.statusCode).toBe(200);
    const capturedMatterId = captured.json().matter.matterId as string;
    const replay = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matters/capture',
      headers: { cookie },
      payload: capturePayload
    });
    expect(replay.json().matter.matterId).toBe(capturedMatterId);
    const captureConflict = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matters/capture',
      headers: { cookie },
      payload: { ...capturePayload, title: '改动' }
    });
    expect(captureConflict.statusCode).toBe(409);
    expect(captureConflict.json().error.code).toBe('matter_capture_request_conflict');

    // The collaboration context now lists both matters.
    const context = await built.app.inject({
      url: `/api/self/v1/collaboration-matter-context?collaborationId=${collaborationId}`,
      headers: { cookie }
    });
    expect(context.statusCode).toBe(200);
    expect(context.json().mode).toBe('multiple_matters');

    // Events, stats, completion.
    const events = await built.app.inject({
      url: `/api/self/v1/matter-events?matterId=${matterId}`,
      headers: { cookie }
    });
    expect(events.json().data.length).toBeGreaterThanOrEqual(3);
    const stats = await built.app.inject({ url: '/api/self/v1/matter-stats', headers: { cookie } });
    expect(stats.statusCode).toBe(200);
    expect(stats.json().inProgress).toBeGreaterThanOrEqual(1);
    const rowVersion = (
      await built.app.inject({
        url: `/api/self/v1/matter?matterId=${matterId}`,
        headers: { cookie }
      })
    ).json().rowVersion as number;
    const completed = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/complete',
      headers: { cookie },
      payload: { matterId, expectedRowVersion: rowVersion, summary: '验收通过', evidenceRefs: [] }
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json().state).toBe('completed');
    const locked = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter/update',
      headers: { cookie },
      payload: { matterId, expectedRowVersion: rowVersion + 1, title: 'x' }
    });
    expect(locked.statusCode).toBe(409);
    void owner;
  });

  it('serves structured facts and evidence replay end to end', async () => {
    const fileConfig = await isolatedMatterConfig();
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      // Legacy identities still require a live work context. Seed it here,
      // rather than depending on another test creating the shared tenant.
      await setup.query(
        "INSERT INTO identity_tenants (id, name, status, kind) VALUES ('local', 'Matter test', 'active', 'organization') ON CONFLICT DO NOTHING"
      );
    } finally {
      await setup.end();
    }
    const runId = randomBytes(4).toString('hex');
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    const owner = await identity.createUser({
      email: `matter-facts-${runId}@example.com`,
      displayName: 'Owner',
      password: 'member-password-1'
    });
    const seedPool = createPool(fileConfig.database, () => {});
    try {
      await seedPool.query(
        `INSERT INTO identity_users
           (id, tenant_id, email, display_name, status, roles, password_hash,
            password_change_required, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'active', '[]'::jsonb, 'x', false, $5, $5)
         ON CONFLICT DO NOTHING`,
        [owner.id, 'local', owner.email, owner.displayName, new Date()]
      );
    } finally {
      await seedPool.end();
    }
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    // The new prefix sits behind the session guard.
    expect((await built.app.inject({ url: '/api/self/v1/matter-facts' })).statusCode).toBe(401);
    const login = await identity.login({
      email: `matter-facts-${runId}@example.com`,
      password: 'member-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;
    const createMatter = async (title: string): Promise<string> => {
      const response = await built.app.inject({
        method: 'POST',
        url: '/api/self/v1/matters',
        headers: { cookie },
        payload: { title }
      });
      expect(response.statusCode, response.body).toBe(201);
      return response.json().matterId as string;
    };
    const sourceId = await createMatter(`来源 ${runId}`);
    const dependentId = await createMatter(`依赖 ${runId}`);

    // Record → confirm by identity (value inheritance) → effective projection.
    const proposed = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts',
      headers: { cookie },
      payload: {
        matterId: sourceId,
        kind: 'decision',
        key: 'release.plan',
        value: { value: '10/16' },
        summary: '发布日期 10/16',
        sourceRef: 'message-1'
      }
    });
    expect(proposed.statusCode).toBe(200);
    const proposal = proposed.json().data[0];
    expect(proposal).toMatchObject({ validity: 'candidate', revision: 1 });
    const confirmed = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts',
      headers: { cookie },
      payload: {
        matterId: sourceId,
        kind: 'decision',
        key: 'release.plan',
        summary: '确认发布日期',
        sourceRef: 'message-2',
        confirm: true,
        supersedes: proposal.factId
      }
    });
    expect(confirmed.statusCode).toBe(200);
    const sourceFacts = confirmed.json().data as {
      factId: string;
      validity: string;
      value: unknown;
    }[];
    expect(sourceFacts.find((item) => item.factId === proposal.factId)!.validity).toBe(
      'superseded'
    );
    expect(sourceFacts.find((item) => item.factId !== proposal.factId)).toMatchObject({
      validity: 'effective',
      value: { value: '10/16' }
    });

    // A confirmed decision on the dependent, then a seeded dependency edge.
    const dependentDecision = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts',
      headers: { cookie },
      payload: {
        matterId: dependentId,
        kind: 'decision',
        key: 'website.copy',
        value: {},
        summary: '文案定稿',
        sourceRef: 'message-9',
        confirm: true
      }
    });
    expect(dependentDecision.statusCode).toBe(200);
    const relationPool = createPool(fileConfig.database, () => {});
    try {
      await relationPool.query(
        `INSERT INTO matter_relations
           (tenant_id, relation_id, from_matter, to_matter, kind, source_ref,
            version, created_by_type, created_by_id, created_at)
         VALUES ('local', $1, $2, $3, 'dependency', 'seed', 1, 'human', $4, $5)`,
        [`rel-pg-${runId}`, dependentId, sourceId, owner.id, new Date()]
      );
    } finally {
      await relationPool.end();
    }

    // Evidence on the source marks its own decision and propagates to the
    // dependent's matching effective key.
    const evidencePayload = {
      eventId: `ev-pg-${runId}`,
      matterId: sourceId,
      sourceRef: 'https://example.com/news',
      affectedKeys: ['release.plan', 'website.copy']
    };
    const observed = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts/evidence',
      headers: { cookie },
      payload: evidencePayload
    });
    expect(observed.statusCode).toBe(200);
    const sourceNow = observed.json().data as { key: string; validity: string }[];
    // The superseded proposal keeps the same key; the confirmed decision is
    // the one evidence marks for re-verification.
    const planFacts = sourceNow.filter((item) => item.key === 'release.plan');
    expect(planFacts.map((item) => item.validity).sort()).toEqual([
      'pending_verification',
      'superseded'
    ]);
    const dependentFacts = await built.app.inject({
      url: `/api/self/v1/matter-facts?matterId=${dependentId}`,
      headers: { cookie }
    });
    expect(
      (dependentFacts.json().data as { key: string; validity: string }[]).find(
        (item) => item.key === 'website.copy'
      )!.validity
    ).toBe('pending_verification');

    // Replay is a no-op; a changed body on the same occurrence conflicts.
    const replayed = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts/evidence',
      headers: { cookie },
      payload: evidencePayload
    });
    expect(replayed.statusCode).toBe(200);
    expect(replayed.json()).toEqual(observed.json());
    const conflicted = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/matter-facts/evidence',
      headers: { cookie },
      payload: { ...evidencePayload, sourceRef: 'different-source' }
    });
    expect(conflicted.statusCode).toBe(409);
    expect(conflicted.json().error.code).toBe('matter_conflict');

    // The receipt journal and the fact audit events are visible in order.
    const events = await built.app.inject({
      url: `/api/self/v1/matter-events?matterId=${sourceId}`,
      headers: { cookie }
    });
    const types = (events.json().data as { type: string }[]).map((event) => event.type);
    expect(types.filter((type) => type === 'fact_recorded')).toHaveLength(3);
    expect(types).toContain('matter.evidence_received');
    const dependentEvents = await built.app.inject({
      url: `/api/self/v1/matter-events?matterId=${dependentId}`,
      headers: { cookie }
    });
    const dependentTypes = (
      dependentEvents.json().data as { type: string; payload: Record<string, unknown> }[]
    ).filter((event) => event.type === 'fact_recorded');
    expect(dependentTypes.some((event) => 'evidenceEventId' in event.payload)).toBe(true);
  });
});
