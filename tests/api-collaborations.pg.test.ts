import { compatPrincipal } from './helpers/compat-principal.js';
/**
 * US11 slice (a): the /api/v1/collaborations REST family served THROUGH the
 * session-backed compat layer against real PG twins. Pins the retirement
 * contract: create mints one unified Session (never a collaborations row),
 * writes land as session inputs/control through the REAL SessionService, the
 * idempotency ladder keeps its HTTP outcomes, historical rows refuse every
 * write with the retirement notice, and the event tail streams the projected
 * session log.
 *
 * WRITTEN, NOT RUN — executed in the unified verification phase (US14); the
 * PG describes skip silently without .local/test-database.yaml.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import http from 'node:http';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { Context } from '@keeco/cordis';
import { MonitorService } from '@keeco/monitor';
import type { Pool } from 'pg';
import { configSchema, loadConfig } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { createPool, migrate } from '@keeco/storage';
import {
  PgSessionAdmission,
  PgSessionStore,
  SessionService,
  type SessionActorRef,
  type SessionExecutionPort
} from '@keeco/session';
import { CollaborationCompat } from './helpers/retired-api/collaboration-compat.js';
import { registerCollaborationRoutes } from './helpers/retired-api/collaborations.js';
import { readSessionToken } from '../apps/api/src/session-auth.js';

const configPath = resolve('.local/test-database.yaml');
const describePg = existsSync(configPath) ? describe : describe.skip;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const TENANT = 'tenant-collab-v1';
const WORKSPACE = 'default';
const OWNER = 'usr-v1-owner';

/** Minimal ledger port: submits real agent_runs rows bound to the session. */
class LedgerPort implements SessionExecutionPort {
  private seq = 0;
  constructor(private readonly pool: Pool) {}
  async preflight() {
    return { ok: true as const };
  }
  async submitRun(input: {
    idempotencyKey: string;
    sessionId: string;
    inputId: string;
    prompt: string;
    actor: SessionActorRef;
    targetRunId?: string;
    kind: 'advance' | 'steer' | 'queue' | 'context';
  }) {
    if (input.kind === 'steer') {
      return { outcome: 'deferred' as const, reason: 'steer_run_input_adoption_pending' };
    }
    this.seq += 1;
    const runId = `run-v1-${this.seq}-${randomBytes(4).toString('hex')}`;
    // The submitting lane's ceiling names the session's own tenant/workspace
    // (the identity lane mints in the principal's tenant, not the default).
    const ceiling = (input.actor.authorityCeiling ?? {}) as {
      tenantId?: string;
      workspaceId?: string;
    };
    await this.pool.query(
      `INSERT INTO agent_runs (id, tenant_id, workspace_id, session_id, authority, idempotency_key,
                               idempotency_digest, status, input, budget, usage,
                               lease_generation, barrier, driver_state, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'v1-route-test', $5, $6, 'pending',
               $7::jsonb, '{}'::jsonb, '{}'::jsonb,
               1, 'null'::jsonb, 'null'::jsonb, now(), now())`,
      [
        runId,
        ceiling.tenantId ?? TENANT,
        ceiling.workspaceId ?? WORKSPACE,
        input.sessionId,
        input.idempotencyKey,
        `digest-${input.idempotencyKey}`,
        JSON.stringify({ prompt: input.prompt })
      ]
    );
    return { outcome: 'created' as const, runId };
  }
  async cancelRun(_tenantId: string, _runId: string) {
    return true;
  }
  async runStatus(_tenantId: string, runId: string) {
    const rows = await this.pool.query<{ status: string }>(
      `SELECT status FROM agent_runs WHERE id = $1`,
      [runId]
    );
    return rows.rows[0] ? { status: rows.rows[0].status } : null;
  }
}

interface Harness {
  pool: Pool;
  store: PgSessionStore;
  compat: CollaborationCompat;
  app: FastifyInstance;
  /** Present on the identity-backed lane; the tenant its users live in. */
  identity?: IdentityService;
  identityTenant?: string;
}

async function harness(options: { identity?: boolean } = {}): Promise<Harness> {
  const config = await loadConfig(configPath);
  if (!config.database) throw new Error('Missing test database');
  const schema = `collab_v1_${randomBytes(8).toString('hex')}`;
  const pool = createPool({ ...config.database, schema }, () => {});
  cleanup.push(async () => {
    try {
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  });
  await migrate(pool, resolve('migrations'), schema);
  const store = new PgSessionStore(pool);
  const sessions = new SessionService({
    store,
    admission: new PgSessionAdmission(pool),
    execution: new LedgerPort(pool)
  });
  const compat = new CollaborationCompat({ store, pool, sessions });
  const app = Fastify({ logger: false });
  if (!options.identity)
    app.addHook('onRequest', async (request) => {
      request.sessionPrincipal = compatPrincipal(TENANT, OWNER);
    });
  let identity: IdentityService | undefined;
  let identityTenant: string | undefined;
  if (options.identity) {
    // The identity-backed lane mirrors buildApp's app-level principal
    // decorator for /api/v1: the cookie resolves through the real identity
    // service, and the translated routes read the resolved principal.
    identityTenant = 'local';
    identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: identityTenant,
      sessionTtlMs: 3_600_000,
      rememberMeTtlMs: 3_600_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 60_000 })
    });
    const cookieName = configSchema.parse({}).identity.cookieName;
    const resolver = identity;
    app.decorateRequest('sessionPrincipal', null);
    app.addHook('onRequest', async (request) => {
      const token = readSessionToken(request.headers.cookie, cookieName);
      if (!token) return;
      const principal = await resolver.resolveSession(token);
      if (principal) request.sessionPrincipal = principal;
    });
  }
  registerCollaborationRoutes(app, {
    compat: () => compat,
    monitor: new MonitorService(new Context(), { capacity: 32 }),
    kickExecution: () => {},
    workspaceId: WORKSPACE,
    defaultTenantId: identityTenant ?? TENANT
  });
  cleanup.push(() => app.close());
  return {
    pool,
    store,
    compat,
    app,
    ...(identity ? { identity } : {}),
    ...(identityTenant ? { identityTenant } : {})
  };
}

/** A created user with a login cookie (identity-backed lane). */
async function user(
  h: Harness,
  name: string
): Promise<{ cookie: string; id: string; email: string }> {
  if (!h.identity) throw new Error('identity lane not enabled');
  const email = `${name}@matrix.test`;
  const created = await h.identity.createUser({
    email,
    displayName: name,
    password: 'matrix-password-1'
  });
  const login = await h.identity.login({
    email,
    password: 'matrix-password-1',
    ip: '127.0.0.1',
    userAgent: 'vitest'
  });
  if (!login.ok) throw new Error(`login failed for ${name}`);
  const cookieName = configSchema.parse({}).identity.cookieName;
  return { cookie: `${cookieName}=${login.sessionToken}`, id: created.id, email };
}

async function mint(
  h: Harness,
  title: string,
  actor?: { id: string; cookie: string }
): Promise<string> {
  const created = await h.app.inject({
    method: 'POST',
    url: '/api/v1/collaborations',
    ...(actor ? { headers: { cookie: actor.cookie } } : {}),
    payload: { kind: 'group', purpose: 'general', title, ownerId: actor?.id ?? OWNER }
  });
  expect(created.statusCode, JSON.stringify(created.json())).toBe(201);
  return (created.json() as { collaboration: { collaborationId: string } }).collaboration
    .collaborationId;
}

/** A pre-0164 readonly row, exactly as the legacy writer left it. */
async function seedReadonly(h: Harness, id: string, ownerId = OWNER): Promise<void> {
  // The tenant the routes resolve under on this harness (the identity lane
  // resolves the cookie principal's tenant, else the deployment tenant).
  const tenant = h.identityTenant ?? TENANT;
  await h.pool.query(
    `INSERT INTO collaborations (id, tenant_id, workspace_id, kind, purpose, title, created_at, updated_at)
     VALUES ($1, $2, $3, 'task', 'conversion', 'Frozen outer run', now(), now())`,
    [id, tenant, WORKSPACE]
  );
  await h.pool.query(
    `INSERT INTO collaboration_participants
    (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, created_at, updated_at)
    VALUES($1,$2,'human',$3,'owner','collaboration','active',$3,now(),now())`,
    [`owner-${id}`, id, ownerId]
  );
  await h.pool.query(
    `INSERT INTO collaboration_events VALUES($1,1,'collaboration.created',$2::jsonb,now())`,
    [id, JSON.stringify({ ownerId })]
  );
}

describePg('collaboration v1 REST over the compat layer (slice a)', () => {
  it('create mints one session under an opaque handle; never a collaborations row; list keysets', async () => {
    const h = await harness();
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      payload: { kind: 'task', purpose: 'automation', title: 'Minted', ownerId: OWNER }
    });
    expect(created.statusCode).toBe(201);
    const envelope = (created.json() as { collaboration: Record<string, unknown> }).collaboration;
    expect(envelope).toMatchObject({
      kind: 'personal',
      purpose: 'general',
      title: 'Minted',
      sessionId: expect.any(String) as unknown
    });
    const handle = envelope['collaborationId'] as string;
    const legacyRows = await h.pool.query<{ count: string }>(
      `SELECT count(*) AS count FROM collaborations WHERE id = $1`,
      [handle]
    );
    expect(Number(legacyRows.rows[0]!.count)).toBe(0);

    const second = await mint(h, 'Second mint');
    void second;
    // Historical handles list alongside mints; age one to pin the keyset.
    await seedReadonly(h, 'collab-v1-historical');
    await seedReadonly(h, 'collab-v1-older');
    await h.pool.query(
      `UPDATE collaborations SET updated_at = now() - interval '1 hour' WHERE id = $1`,
      ['collab-v1-older']
    );

    const page1 = await h.app.inject({ url: '/api/v1/collaborations?limit=2' });
    expect(page1.statusCode).toBe(200);
    const entries = (page1.json() as { collaborations: Record<string, unknown>[] }).collaborations;
    expect(entries).toHaveLength(2);
    const boundary = entries[1]!;
    const page2 = await h.app.inject({
      url: `/api/v1/collaborations?limit=2&afterCreatedAt=${encodeURIComponent(
        String(boundary['updatedAt'])
      )}&afterId=${boundary['collaborationId']}`
    });
    expect(page2.statusCode).toBe(200);
    const rest = (page2.json() as { collaborations: Record<string, unknown>[] }).collaborations;
    expect(rest.every((e) => e['collaborationId'] !== boundary['collaborationId'])).toBe(true);

    const detail = await h.app.inject({ url: `/api/v1/collaborations/${handle}` });
    expect(detail.statusCode).toBe(200);
    expect(
      (detail.json() as { collaboration: Record<string, unknown> }).collaboration
    ).toMatchObject({
      collaborationId: handle,
      title: 'Minted'
    });
    const unknown = await h.app.inject({ url: '/api/v1/collaborations/no-such' });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('COLLABORATION_NOT_FOUND');
  });

  it('translates participants onto the ONE roster; owner-add refuses; readonly freezes', async () => {
    const h = await harness();
    const handle = await mint(h, 'Roster');
    const add = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/participants`,
      payload: {
        principalType: 'agent',
        principalId: 'ag-v1',
        role: 'contributor',
        scope: 'collaboration',
        actorType: 'human',
        actorId: OWNER
      }
    });
    expect(add.statusCode, JSON.stringify(add.json())).toBe(201);
    expect(add.json()).toMatchObject({ outcome: 'added' });
    expect(add.json().participant).toMatchObject({
      principalId: 'ag-v1',
      role: 'contributor',
      status: 'active'
    });
    const again = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/participants`,
      payload: {
        principalType: 'agent',
        principalId: 'ag-v1',
        role: 'contributor',
        scope: 'collaboration',
        actorType: 'human',
        actorId: OWNER
      }
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().outcome).toBe('duplicate');
    const ownerAdd = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/participants`,
      payload: {
        principalType: 'human',
        principalId: 'usr-second',
        role: 'owner',
        scope: 'collaboration',
        actorType: 'human',
        actorId: OWNER
      }
    });
    expect(ownerAdd.statusCode).toBe(403);
    expect(ownerAdd.json().error.code).toBe('PARTICIPANT_REJECTED');
    const roster = await h.app.inject({ url: `/api/v1/collaborations/${handle}/participants` });
    expect(roster.statusCode).toBe(200);
    const participants = (roster.json() as { participants: Record<string, unknown>[] })
      .participants;
    expect(participants).toHaveLength(2);
    expect(participants.some((p) => p['principalId'] === OWNER && p['role'] === 'owner')).toBe(
      true
    );

    await seedReadonly(h, 'collab-v1-frozen');
    const frozen = await h.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations/collab-v1-frozen/participants',
      payload: {
        principalType: 'human',
        principalId: 'usr-anyone',
        role: 'contributor',
        scope: 'collaboration',
        actorType: 'human',
        actorId: OWNER
      }
    });
    expect(frozen.statusCode).toBe(410);
    expect(frozen.json().error.code).toBe('COLLABORATION_RETIRED');
  });

  it('posts messages as session inputs; non-text kinds and withdrawals retire; paging holds', async () => {
    const h = await harness();
    const handle = await mint(h, 'Messages');
    const posted = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages`,
      payload: { type: 'text', authorType: 'human', authorId: OWNER, content: 'hello compat' }
    });
    expect(posted.statusCode, JSON.stringify(posted.json())).toBe(201);
    expect(posted.json()).toMatchObject({ outcome: 'posted' });
    expect(typeof posted.json().inputId).toBe('string');

    const proposal = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages`,
      payload: { type: 'proposal', authorType: 'human', authorId: OWNER, content: 'x' }
    });
    expect(proposal.statusCode).toBe(410);
    const withdraw = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages/whatever/withdraw`
    });
    expect(withdraw.statusCode).toBe(410);

    const feed = await h.app.inject({ url: `/api/v1/collaborations/${handle}/messages` });
    expect(feed.statusCode).toBe(200);
    const messages = (feed.json() as { messages: Record<string, unknown>[] }).messages;
    expect(messages.length).toBeGreaterThanOrEqual(1);
    expect(messages.at(-1)).toMatchObject({
      collaborationId: handle,
      threadId: 'main',
      type: 'text',
      content: 'hello compat'
    });
    const lastSeq = messages.at(-1)!['seq'] as number;
    const tail = await h.app.inject({
      url: `/api/v1/collaborations/${handle}/messages?afterSeq=${lastSeq}`
    });
    expect((tail.json() as { messages: unknown[] }).messages).toHaveLength(0);
  });

  it('submits runs as session inputs with the idempotency ladder; commands translate to control', async () => {
    const h = await harness();
    const handle = await mint(h, 'Runs');
    const submitted = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/runs`,
      payload: { requestKey: 'rk-v1-0001', prompt: 'do the thing' }
    });
    expect(submitted.statusCode, JSON.stringify(submitted.json())).toBe(202);
    expect(submitted.json().outcome).toBe('submitted');
    const inputId = submitted.json().inputId as string;

    const replay = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/runs`,
      payload: { requestKey: 'rk-v1-0001', prompt: 'do the thing' }
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().inputId).toBe(inputId);

    const conflict = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/runs`,
      payload: { requestKey: 'rk-v1-0001', prompt: 'a different prompt' }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('IDEMPOTENCY_CONFLICT');

    // The ledger run the port minted projects back through the handle.
    const runs = await h.app.inject({ url: `/api/v1/collaborations/${handle}/runs` });
    expect(runs.statusCode).toBe(200);
    const list = (runs.json() as { runs: Record<string, unknown>[] }).runs;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      collaborationId: handle,
      status: 'queued',
      prompt: 'do the thing'
    });
    const runId = list[0]!['runId'] as string;
    const detail = await h.app.inject({ url: `/api/v1/collaborations/${handle}/runs/${runId}` });
    expect(detail.statusCode).toBe(200);

    const stop = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/runs/${runId}/command`,
      payload: { command: 'cancel' }
    });
    expect(stop.statusCode, JSON.stringify(stop.json())).toBe(200);
    expect(stop.json().outcome).toBe('accepted');
    expect(typeof stop.json().controlRevision).toBe('number');
    const retry = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/runs/${runId}/command`,
      payload: { command: 'retry' }
    });
    expect(retry.statusCode).toBe(409);
    expect(retry.json().error.code).toBe('COMMAND_REJECTED');

    const ask = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/runs/${runId}/ask`,
      payload: { question: 'which file?' }
    });
    expect(ask.statusCode).toBe(200);
    expect(ask.json().outcome).toBe('accepted');
    const answer = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/runs/${runId}/input`,
      payload: { authorId: OWNER, answer: 'that one' }
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.json().outcome).toBe('accepted');

    await seedReadonly(h, 'collab-v1-runs-frozen');
    const frozen = await h.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations/collab-v1-runs-frozen/runs',
      payload: { requestKey: 'rk-frozen', prompt: 'x' }
    });
    expect(frozen.statusCode).toBe(410);
  });

  it('serves the event page contract and streams the tail with resumable ids', async () => {
    const h = await harness();
    const handle = await mint(h, 'Events');
    const seeded = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages`,
      payload: { type: 'text', authorType: 'human', authorId: OWNER, content: 'seed the log' }
    });
    expect(seeded.statusCode, JSON.stringify(seeded.json())).toBe(201);
    const page = await h.app.inject({
      url: `/api/v1/collaborations/${handle}/events?after=0`
    });
    expect(page.statusCode).toBe(200);
    const body = page.json() as {
      events: { seq: number; type: string }[];
      cursor: number;
      head: number;
    };
    expect(body.events.length).toBeGreaterThanOrEqual(1);
    expect(body.cursor).toBe(body.events.at(-1)!.seq);
    expect(body.head).toBeGreaterThanOrEqual(body.cursor);

    // The live tail replays the backlog from `after` as SSE frames.
    await h.app.listen({ port: 0, host: '127.0.0.1' });
    const address = h.app.server.address();
    if (!address || typeof address === 'string') throw new Error('expected TCP listener');
    const streamed = await new Promise<string>((resolveStream, rejectStream) => {
      const request = http.get(
        {
          host: '127.0.0.1',
          port: address.port,
          path: `/api/v1/collaborations/${handle}/events/stream?after=0`
        },
        (response) => {
          if (response.statusCode !== 200) {
            rejectStream(new Error(`stream status ${response.statusCode}`));
            return;
          }
          let bodyText = '';
          response.on('data', (chunk: Buffer) => {
            bodyText += chunk.toString('utf8');
            if (bodyText.includes('event: collaboration-event')) {
              request.destroy();
              resolveStream(bodyText);
            }
          });
        }
      );
      request.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ECONNRESET') rejectStream(error);
      });
      setTimeout(() => rejectStream(new Error('stream backlog timed out')), 5_000);
    });
    expect(streamed).toContain('event: collaboration-event');
    expect(streamed).toContain(`id: ${body.events[0]!.seq}`);
    await h.app.close();
  });

  it('answers the transitional session-binding face: born-bound, never migratable, never historical', async () => {
    // The binding face demands a principal ("需要登录后绑定会话") — it is the
    // authenticated frontend's transitional call, so this test runs the
    // identity lane end to end.
    const h = await harness({ identity: true });
    const member = await user(h, 'binder');
    const handle = await mint(h, 'Binding', member);
    const resolved = await h.compat.resolve(h.identityTenant!, handle);
    if (resolved?.disposition !== 'translated') throw new Error('expected translated');
    const anonymous = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/session-binding`,
      payload: { sessionId: resolved.sessionId }
    });
    expect(anonymous.statusCode).toBe(401);
    const stranger = await user(h, 'binding-stranger');
    const foreign = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/session-binding`,
      headers: { cookie: stranger.cookie },
      payload: { sessionId: resolved.sessionId }
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).not.toHaveProperty('collaboration');
    const bound = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/session-binding`,
      headers: { cookie: member.cookie },
      payload: { sessionId: resolved.sessionId }
    });
    expect(bound.statusCode, bound.body).toBe(200);
    expect(bound.json().outcome).toBe('bound');
    const elsewhere = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/session-binding`,
      headers: { cookie: member.cookie },
      payload: { sessionId: 'session-somewhere-else' }
    });
    expect(elsewhere.statusCode).toBe(409);
    expect(elsewhere.json().error.code).toBe('SESSION_BOUND_ELSEWHERE');
    await seedReadonly(h, 'collab-v1-bind-frozen', member.id);
    const frozen = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/collab-v1-bind-frozen/session-binding`,
      headers: { cookie: member.cookie },
      payload: { sessionId: 'session-any' }
    });
    expect(frozen.statusCode).toBe(410);
    expect(frozen.json().error.code).toBe('COLLABORATION_RETIRED');
  });
});

describePg('collaboration v1 actor binding and role matrix (identity-backed)', () => {
  it('binds every declared actor to the session user', async () => {
    const h = await harness({ identity: true });
    const owner = await user(h, 'owner');
    const foreignCreate = await h.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie: owner.cookie },
      payload: { kind: 'task', purpose: 'general', title: 'Nope', ownerId: 'someone-else' }
    });
    expect(foreignCreate.statusCode).toBe(403);
    expect(foreignCreate.json().error.code).toBe('ACTOR_MISMATCH');
    const own = await h.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie: owner.cookie },
      payload: { kind: 'task', purpose: 'general', title: 'Mine', ownerId: owner.id }
    });
    expect(own.statusCode, own.body).toBe(201);
    const handle = own.json().collaboration.collaborationId as string;

    // Messages: the session speaks only as itself, never as another user and
    // never as an agent/service principal.
    const asOther = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages`,
      headers: { cookie: owner.cookie },
      payload: { type: 'text', authorType: 'human', authorId: 'someone-else', content: 'hi' }
    });
    expect(asOther.statusCode).toBe(403);
    expect(asOther.json().error.code).toBe('ACTOR_MISMATCH');
    const asAgent = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages`,
      headers: { cookie: owner.cookie },
      payload: { type: 'text', authorType: 'agent', authorId: owner.id, content: 'hi' }
    });
    expect(asAgent.statusCode).toBe(403);
    const asSelf = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages`,
      headers: { cookie: owner.cookie },
      payload: { type: 'text', authorType: 'human', authorId: owner.id, content: 'hello' }
    });
    expect(asSelf.statusCode, asSelf.body).toBe(201);
    expect(asSelf.json()).toMatchObject({ outcome: 'posted' });

    // Participant add: the actor must be the session user.
    const addByOther = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/participants`,
      headers: { cookie: owner.cookie },
      payload: {
        principalType: 'agent',
        principalId: 'agent-1',
        role: 'contributor',
        scope: 'collaboration',
        actorType: 'human',
        actorId: 'someone-else'
      }
    });
    expect(addByOther.statusCode).toBe(403);
    expect(addByOther.json().error.code).toBe('ACTOR_MISMATCH');
    const addBySelf = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/participants`,
      headers: { cookie: owner.cookie },
      payload: {
        principalType: 'agent',
        principalId: 'agent-1',
        role: 'contributor',
        scope: 'collaboration',
        actorType: 'human',
        actorId: owner.id
      }
    });
    expect(addBySelf.statusCode, addBySelf.body).toBe(201);
  });

  it('gates mutations by the mapped roster role; reads stay member-wide; withdraw retired', async () => {
    const h = await harness({ identity: true });
    const owner = await user(h, 'owner');
    const observer = await user(h, 'observer');
    const contributor = await user(h, 'contributor');
    const stranger = await user(h, 'stranger');
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie: owner.cookie },
      payload: { kind: 'group', purpose: 'general', title: 'Roles', ownerId: owner.id }
    });
    expect(created.statusCode).toBe(201);
    const handle = created.json().collaboration.collaborationId as string;
    const add = (principalId: string, role: string) =>
      h.app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${handle}/participants`,
        headers: { cookie: owner.cookie },
        payload: {
          principalType: 'human',
          principalId,
          role,
          scope: 'collaboration',
          actorType: 'human',
          actorId: owner.id
        }
      });
    const observerAdded = await add(observer.id, 'observer');
    expect(observerAdded.statusCode, observerAdded.body).toBe(201);
    const contributorAdded = await add(contributor.id, 'contributor');
    expect(contributorAdded.statusCode, contributorAdded.body).toBe(201);

    // Stranger: any write is denied before an existence probe helps them.
    const strangerPost = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages`,
      headers: { cookie: stranger.cookie },
      payload: { type: 'text', authorType: 'human', authorId: stranger.id, content: 'hi' }
    });
    expect(strangerPost.statusCode).toBe(403);
    expect(strangerPost.json().error.code).toBe('NOT_PARTICIPANT');
    const strangerRead = await h.app.inject({
      url: `/api/v1/collaborations/${handle}/messages`,
      headers: { cookie: stranger.cookie }
    });
    expect(strangerRead.statusCode).toBe(404);

    // Observer (session viewer): reads yes, every write no.
    const observerRead = await h.app.inject({
      url: `/api/v1/collaborations/${handle}/messages`,
      headers: { cookie: observer.cookie }
    });
    expect(observerRead.statusCode).toBe(200);
    const observerPost = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages`,
      headers: { cookie: observer.cookie },
      payload: { type: 'text', authorType: 'human', authorId: observer.id, content: 'hi' }
    });
    expect(observerPost.statusCode).toBe(403);
    expect(observerPost.json().error.code).toBe('ROLE_FORBIDDEN');
    const observerRun = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/runs`,
      headers: { cookie: observer.cookie },
      payload: { requestKey: 'observer-run-1', prompt: 'do something' }
    });
    expect(observerRun.statusCode).toBe(403);
    expect(observerRun.json().error.code).toBe('ROLE_FORBIDDEN');
    const observerAdd = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/participants`,
      headers: { cookie: observer.cookie },
      payload: {
        principalType: 'agent',
        principalId: 'agent-x',
        role: 'contributor',
        scope: 'collaboration',
        actorType: 'human',
        actorId: observer.id
      }
    });
    expect(observerAdd.statusCode).toBe(403);
    expect(observerAdd.json().error.code).toBe('ROLE_FORBIDDEN');

    // Contributor (session editor): posts and runs.
    const post = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages`,
      headers: { cookie: contributor.cookie },
      payload: {
        type: 'text',
        authorType: 'human',
        authorId: contributor.id,
        content: 'working on it'
      }
    });
    expect(post.statusCode, post.body).toBe(201);
    const inputId = post.json().inputId as string;
    const run = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/runs`,
      headers: { cookie: contributor.cookie },
      payload: { requestKey: 'contributor-run-1', prompt: 'run this' }
    });
    expect(run.statusCode, run.body).toBe(202);

    // Withdrawal retired with the aggregate on BOTH roles: the contributor
    // lacks the legacy action, and even the owner meets the retirement
    // refusal — the unified log is append-only.
    const contributorWithdraw = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages/${inputId}/withdraw`,
      headers: { cookie: contributor.cookie }
    });
    expect(contributorWithdraw.statusCode).toBe(403);
    expect(contributorWithdraw.json().error.code).toBe('ROLE_FORBIDDEN');
    const ownerWithdraw = await h.app.inject({
      method: 'POST',
      url: `/api/v1/collaborations/${handle}/messages/${inputId}/withdraw`,
      headers: { cookie: owner.cookie }
    });
    expect(ownerWithdraw.statusCode).toBe(410);
    expect(ownerWithdraw.json().error.code).toBe('COLLABORATION_RETIRED');
  });
});

describePg('C1/C2 compatibility read authorization', () => {
  it('does not disclose owner-only or pre-invitation content through HTTP events/messages/list', async () => {
    const h = await harness({ identity: true });
    const owner = await user(h, 'acl-owner');
    const viewer = await user(h, 'acl-viewer');
    const stranger = await user(h, 'acl-stranger');
    const tenantId = h.identityTenant!;
    const minted = await h.compat.mint({
      tenantId,
      workspaceId: WORKSPACE,
      ownerId: owner.id,
      title: 'Private session'
    });
    await h.store.addMembership({
      tenantId,
      sessionId: minted.sessionId,
      principalType: 'human',
      principalId: viewer.id,
      role: 'viewer',
      historyGrant: false,
      historyFromInputSeq: 3,
      now: new Date()
    });
    await h.store.appendEvents(
      { tenantId },
      minted.sessionId,
      [
        { name: 'past-secret', seq: 1, audience: 'members' as const },
        { name: 'owner-secret', seq: 3, audience: 'owner' as const },
        { name: 'visible', seq: 3, audience: 'members' as const }
      ].map(({ name, seq, audience }) => ({
        eventId: name,
        type: 'input.accepted',
        source: { kind: 'session', id: minted.sessionId, eventId: name },
        actor: { type: 'human' as const, id: owner.id },
        audience,
        payload: { sourceInputSeq: seq, excerpt: name },
        occurredAt: new Date()
      }))
    );
    for (const endpoint of ['events', 'messages']) {
      const response = await h.app.inject({
        url: `/api/v1/collaborations/${minted.handle}/${endpoint}`,
        headers: { cookie: viewer.cookie }
      });
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('visible');
      expect(response.body).not.toContain('past-secret');
      expect(response.body).not.toContain('owner-secret');
    }
    const response = await h.app.inject({
      url: '/api/v1/collaborations',
      headers: { cookie: stranger.cookie }
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(minted.handle);
    const direct = await h.app.inject({
      url: `/api/v1/collaborations/${minted.sessionId}/events`,
      headers: { cookie: owner.cookie }
    });
    expect(direct.statusCode).toBe(404);
  });
});
