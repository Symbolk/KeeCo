import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Pool } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { keeContributionSchema, keeSyncHeader } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import { PgSessionStore } from '@keeco/session';
import { collaborateWithKee } from '../apps/api/src/kee/enterprise.js';
import { receiveSnapshot } from '../apps/api/src/kee/enterprise-sync.js';
import { openMigratedTestPool } from './helpers/bounded-test-database.js';

const cleanup: (() => Promise<unknown>)[] = [];
let pool: Pool;
const actor = { tenantId: newEntityId(), userId: newEntityId() };
const binding = {
  sessionId: newEntityId(),
  accountId: newEntityId(),
  deviceId: newEntityId(),
  grantId: newEntityId(),
  pairingId: newEntityId(),
  instanceId: newEntityId(),
  revision: 1,
  credentialGeneration: 1
};
const target = {
  sessionId: binding.sessionId,
  grantId: binding.grantId,
  pairingId: binding.pairingId,
  targetDeviceId: binding.instanceId
};
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const subject = newEntityId();
const identity =
  subject + '.' + publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
const signature = (parsed: unknown) =>
  sign(null, Buffer.from(JSON.stringify(parsed)), privateKey).toString('base64url');

beforeAll(async () => {
  const config = await loadConfig(
    process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'
  );
  if (!config.database) throw new Error('Independent test database required');
  pool = await openMigratedTestPool(config.database, cleanup);
  await new PgSessionStore(pool).createSession({
    ...actor,
    sessionId: binding.sessionId,
    workspaceId: 'default',
    ownerType: 'human',
    ownerId: actor.userId,
    title: '协作',
    now: new Date()
  });
}, 60_000);
afterAll(async () => {
  for (const close of cleanup.reverse()) await close();
});

it('reuses a receipt only under the same membership and grant versions', async () => {
  const record = keeContributionSchema.parse({
    version: 1,
    operation: 'observe',
    requestId: newEntityId(),
    identity,
    target,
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
  const packet = { record, signature: signature(record) };
  const db = await pool.connect();
  try {
    const observe = (revision = binding.revision) =>
      collaborateWithKee(db, actor, { ...binding, revision }, identity, packet);
    const first = await observe();
    expect((await observe()).receipt.id).toBe(first.receipt.id);
    expect(first.receipt.representedUserId).toBe(actor.userId);
    await expect(observe(binding.revision + 1)).rejects.toThrow('kee_receipt_authority_changed');
    await db.query('UPDATE session_memberships SET policy_revision=policy_revision+1 WHERE id=$1', [
      first.receipt.membershipId
    ]);
    await expect(observe()).rejects.toThrow('kee_receipt_authority_changed');
  } finally {
    db.release();
  }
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
