import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Pool } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { newSessionToken } from '@keeco/identity';
import { keeContributionSchema, keeSyncHeader } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import { PgSessionStore } from '@keeco/session';
import { collaborateWithKee, enterpriseKeeRecords } from '../apps/api/src/kee/enterprise.js';
import { receiveSnapshot } from '../apps/api/src/kee/enterprise-sync.js';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

let world: Awaited<ReturnType<typeof cloudCredentialWorld>>;
let pool: Pool;
let actor: { tenantId: string; userId: string };
let headers: { cookie: string; host: string; origin: string };
const deviceKey = newSessionToken();
const memberSession = newEntityId();
let binding: import('@keeco/identity').CloudPeerSessionBinding;
let target: import('@keeco/contracts').KeeContribution['target'];
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const subject = newEntityId();
const identity =
  subject + '.' + publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
const signature = (parsed: unknown) =>
  sign(null, Buffer.from(JSON.stringify(parsed)), privateKey).toString('base64url');

beforeAll(async () => {
  world = await cloudCredentialWorld();
  pool = world.pool;
  const registration = await world.app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: 'kee-owner@example.test', password: 'Kee-regression-account-123' }
  });
  expect(registration.statusCode, registration.body).toBe(201);
  headers = { host: 'localhost', origin: 'http://localhost', cookie: world.cookieOf(registration) };
  const accountId = registration.json().accountId;
  const member = (
    await pool.query(
      'SELECT u.id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=$1',
      [accountId]
    )
  ).rows[0];
  actor = { userId: member.id, tenantId: member.tenant_id };
  const sessionId = newEntityId();
  await new PgSessionStore(pool).createSession({
    tenantId: actor.tenantId,
    sessionId,
    workspaceId: 'default',
    ownerType: 'human',
    ownerId: actor.userId,
    title: '协作',
    now: new Date()
  });
  const store = new PgSessionStore(pool);
  await store.createSession({
    tenantId: actor.tenantId,
    sessionId: memberSession,
    workspaceId: 'default',
    ownerType: 'human',
    ownerId: newEntityId(),
    title: '重新加入',
    now: new Date()
  });
  await store.addMembership({
    tenantId: actor.tenantId,
    sessionId: memberSession,
    principalType: 'human',
    principalId: actor.userId,
    role: 'editor',
    historyGrant: false,
    now: new Date()
  });
  const issued = await world.app.inject({
    method: 'POST',
    url: '/api/v1/account/device-access',
    headers
  });
  expect(issued.statusCode, issued.body).toBe(200);
  const { code } = JSON.parse(
    Buffer.from(
      issued.json().authorizationCode.slice('keeco-connect:'.length),
      'base64url'
    ).toString()
  );
  const paired = await world.app.inject({
    method: 'POST',
    url: '/api/v1/connectors/devices/pairing/consume',
    payload: { code, deviceKey, metadata: { ip: null, userAgent: 'Kee regression' } }
  });
  expect(paired.statusCode, paired.body).toBe(200);
  const deviceId = paired.json().deviceId;
  const granted = await world.app.inject({
    method: 'POST',
    url: '/api/v1/account/device-access/session-grant',
    headers,
    payload: {
      deviceId,
      purpose: 'Kee collaboration',
      ttlSeconds: 3600,
      session: {
        sessionIds: [sessionId, memberSession],
        actions: ['read', 'kee.read', 'kee.contribute', 'kee.sync'],
        keeIdentity: identity
      }
    }
  });
  expect(granted.statusCode, granted.body).toBe(200);
  const grant = granted.json();
  binding = {
    sessionId,
    accountId,
    deviceId,
    instanceId: grant.resourceId,
    grantId: grant.id,
    pairingId: grant.pairingId,
    revision: grant.revision,
    credentialGeneration: 1
  };
  target = {
    sessionId,
    pairingId: grant.pairingId,
    grantId: grant.id,
    targetDeviceId: grant.resourceId
  };
}, 60_000);
afterAll(async () => {
  await world?.close();
}, 60_000);

function observation(destination = target) {
  const record = keeContributionSchema.parse({
    version: 1,
    operation: 'observe',
    requestId: newEntityId(),
    identity,
    target: destination,
    mode: 'represent-owner',
    sourceSessionId: null,
    eventId: null,
    title: '核对共享判断',
    summary: '',
    methods: [],
    sourceMode: null,
    sourceAuthorityId: null,
    sourceDeliveredAt: null
  });
  return { record, signature: signature(record) };
}

it('starts a fresh receipt audience when a removed member rejoins without history', async () => {
  const store = new PgSessionStore(pool);
  const memberBinding = { ...binding, sessionId: memberSession };
  const destination = { ...target, sessionId: memberSession };
  const invite = () =>
    store.addMembership({
      tenantId: actor.tenantId,
      sessionId: memberSession,
      principalType: 'human',
      principalId: actor.userId,
      role: 'editor',
      historyGrant: false,
      now: new Date()
    });
  const packet = observation(destination);
  const db = await pool.connect();
  try {
    const observe = (revision = binding.revision) =>
      collaborateWithKee(db, actor, { ...memberBinding, revision }, identity, packet);
    const visible = async () =>
      (await enterpriseKeeRecords(db, actor, memberSession)).map((r) => r.id);
    const first = await observe();
    expect((await observe()).receipt.id).toBe(first.receipt.id);
    expect(first.receipt.representedUserId).toBe(actor.userId);
    expect(await visible()).toContain(first.receipt.id);
    await expect(observe(binding.revision + 1)).rejects.toThrow('kee_receipt_authority_changed');
    expect(
      (await store.removeMembership(actor, memberSession, 'human', actor.userId, new Date()))
        .outcome
    ).toBe('removed');
    expect(await visible()).toEqual([]);
    const rejoined = await invite();
    expect(rejoined.membership.policyRevision).toBeGreaterThan(first.receipt.membershipRevision!);
    await expect(observe()).rejects.toThrow('kee_receipt_authority_changed');
    const fresh = await collaborateWithKee(
      db,
      actor,
      memberBinding,
      identity,
      observation(destination)
    );
    expect(await visible()).toEqual([fresh.receipt.id]);
  } finally {
    db.release();
  }
});

it('returns signed receipts and published snapshot bytes through authenticated account routes', async () => {
  const remote = async (path: string, body: object) => {
    const res = await world.app.inject({
      method: 'POST',
      url: '/api/v1/device-resources/session-request',
      headers: { authorization: 'Bearer ' + deviceKey },
      payload: {
        version: 1,
        ...target,
        method: 'POST',
        path: '/api/v1/sessions/' + binding.sessionId + '/kee/' + path,
        query: {},
        body
      }
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().status, res.body).toBe(200);
    return res.json().body;
  };
  const { receipt } = await remote('contributions', observation());
  const sourceSession = newEntityId();
  const raw = gzipSync(
    JSON.stringify({
      identity,
      subjectId: subject,
      sessionId: sourceSession,
      events: [],
      activity: []
    })
  );
  const header = keeSyncHeader.parse({
    operation: 'kee-session-sync-v1',
    issuedAt: new Date().toISOString(),
    identity,
    target,
    stream: newEntityId(),
    sourceSession,
    revision: 1,
    parts: 1,
    stopped: false,
    digest: createHash('sha256').update(raw).digest('hex')
  });
  const data = raw.toString('base64url');
  expect(
    await remote('sync', { header, signature: signature(header), part: 0, data })
  ).toMatchObject({ complete: true });
  const home = await world.app.inject({ method: 'POST', url: '/api/v1/account/kee/home', headers });
  expect(home.statusCode, home.body).toBe(200);
  expect(home.json().records).toContainEqual(
    expect.objectContaining({ id: receipt.id, subjectId: subject })
  );
  expect(home.json().snapshots).toContainEqual(
    expect.objectContaining({ stream: header.stream, revision: 1 })
  );
  const part = await world.app.inject({
    method: 'POST',
    url: '/api/v1/account/kee/snapshot',
    headers,
    payload: { sessionId: binding.sessionId, stream: header.stream, revision: 1, part: 0 }
  });
  expect(part.statusCode, part.body).toBe(200);
  expect(part.json()).toEqual({ data });
});

it('accepts a full retransfer after incomplete staging without publishing the bad revision', async () => {
  const sourceSession = newEntityId();
  const raw = gzipSync(
    JSON.stringify({
      identity,
      subjectId: subject,
      sessionId: sourceSession,
      events: [],
      activity: []
    })
  );
  const header = keeSyncHeader.parse({
    operation: 'kee-session-sync-v1',
    issuedAt: new Date().toISOString(),
    identity,
    target,
    stream: newEntityId(),
    sourceSession,
    revision: 1,
    parts: 2,
    stopped: false,
    digest: createHash('sha256').update(raw).digest('hex')
  });
  const db = await pool.connect();
  try {
    const send = (part: number, data: Buffer) =>
      receiveSnapshot(db, binding, identity, {
        header,
        signature: signature(header),
        part,
        data: data.toString('base64url')
      });
    const first = raw.subarray(0, 32),
      last = raw.subarray(32);
    expect((await send(0, first.subarray(0, 31))).complete).toBe(false);
    expect((await send(1, last)).complete).toBe(false);
    expect(
      Number(
        (
          await db.query('SELECT published_revision FROM kee_sync_streams WHERE id=$1', [
            header.stream
          ])
        ).rows[0].published_revision
      )
    ).toBe(0);
    expect((await send(0, first)).complete).toBe(false);
    expect((await send(1, last)).complete).toBe(true);
    expect((await send(1, last)).complete).toBe(true);
  } finally {
    db.release();
  }
});
