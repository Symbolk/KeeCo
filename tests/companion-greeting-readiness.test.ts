import { mobileTestOwnerOptions } from './helpers/mobile-secrets.js';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { MobileSqliteDriver } from '../apps/mobile/host/sqlite-driver.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';
import {
  openMobileLocalIdentity,
  mobileLocalOwnerMetadata
} from '../apps/mobile/host/local-identity.js';
import { openTrustedSessionStores } from '../apps/mobile/host/trusted-session-entries.js';
import { SqlitePersonalCompanion } from '../packages/plugins/src/builtin/sessions/service/src/personal-companion-sqlite.js';
import { SqliteSessionStore } from '../packages/plugins/src/builtin/sessions/service/src/sqlite.js';

async function fixture() {
  const driver = MobileSqliteDriver.open(
    new NodeSqliteBinding(':memory:', new DatabaseSync(':memory:'))
  );
  const sha256Hex = (text: string) => createHash('sha256').update(text).digest('hex');
  const identity = await openMobileLocalIdentity(driver, {
    ...mobileTestOwnerOptions('greeting-readiness'),
    sessionTtlMs: 60000,
    rememberMeTtlMs: 60000,
    crypto: { sha256Hex, randomUrlSafeToken: () => randomBytes(32).toString('base64url') }
  });
  const boot = await identity.bootstrap(
    mobileLocalOwnerMetadata({ userAgent: 'isolated-greeting-readiness' })
  );
  const principal = await identity.resolve(boot.token);
  const actor = principal!.owner;
  const stores = await openTrustedSessionStores(
    driver,
    { sha256Hex, now: Date.now },
    async () => actor.ownerId
  );
  const sessionStore = new SqliteSessionStore(driver, {
    bindSessionRun: async () => ({ outcome: 'bound' })
  });
  const companion = new SqlitePersonalCompanion(driver, sessionStore, 'mobile');
  const session = await companion.ensure(actor);
  const count = async () =>
    (
      await driver.query(
        "SELECT count(*) AS total FROM session_events WHERE type='personal-companion.greeting-requested'",
        []
      )
    ).rows[0]!['total'];
  return { driver, actor, stores, companion, session, count };
}

it('does not consume a greeting before a usable default exists, then starts once after configuration', async () => {
  const f = await fixture();
  try {
    const now = new Date();
    const unready = vi.fn(async () => false);
    expect(await f.companion.visit(f.actor, 'Asia/Shanghai', now, false, unready)).toBeNull();
    expect(await f.count()).toBe(0);
    expect(
      await f.stores.admission.listInputs({ tenantId: f.actor.tenantId }, f.session.sessionId, {})
    ).toHaveLength(0);
    const ready = vi.fn(async () => true);
    const greeting = await f.companion.visit(f.actor, 'Asia/Shanghai', now, false, ready);
    expect(greeting?.afterInputSeq).toBe(0);
    expect(await f.count()).toBe(1);
    expect(await f.companion.visit(f.actor, 'Asia/Shanghai', now, false, ready)).toEqual(greeting);
    expect(await f.count()).toBe(1);
    expect(unready).toHaveBeenCalledTimes(1);
  } finally {
    f.driver.close();
  }
});

it('discards an old unadmitted greeting after human input instead of replaying stale afterInputSeq', async () => {
  const f = await fixture();
  try {
    const now = new Date();
    // A historical version prepared this event while its default was unavailable.
    const old = await f.companion.visit(f.actor, 'Asia/Shanghai', now);
    expect(old).not.toBeNull();
    const draft = await f.stores.admission.createDraft(
      f.actor.tenantId,
      f.actor.userId,
      60000,
      now
    );
    const input = await f.stores.admission.accept({
      tenantId: f.actor.tenantId,
      workspaceId: 'mobile',
      sessionId: f.session.sessionId,
      actor: { type: 'human', id: f.actor.userId },
      submissionToken: draft.submissionToken,
      payloadDigest: 'isolated-context',
      kind: 'context',
      content: { text: '本次发布先验证已有流程。' },
      now
    });
    expect(input.outcome).toBe('accepted');
    const ready = vi.fn(async () => true);
    expect(await f.companion.visit(f.actor, 'Asia/Shanghai', now, false, ready)).toBeNull();
    expect(await f.companion.visit(f.actor, 'Asia/Shanghai', now, true, ready)).toBeNull();
    expect(ready).not.toHaveBeenCalled();
    expect(await f.count()).toBe(1);
  } finally {
    f.driver.close();
  }
});

it('preserves an accepted failure when the model becomes unavailable, and explicitly retries when ready', async () => {
  const f = await fixture();
  try {
    const now = new Date();
    const greeting = (await f.companion.visit(f.actor, 'Asia/Shanghai', now))!;
    const result = await f.stores.admission.accept({
      tenantId: f.actor.tenantId,
      workspaceId: 'mobile',
      sessionId: f.session.sessionId,
      actor: {
        type: 'service',
        id: f.session.sessionId,
        authorityCeiling: {
          trigger: 'companion-greeting',
          greetingAfterInputSeq: 0,
          onBehalfOf: { userId: f.actor.userId, source: 'http-session' }
        }
      },
      submissionToken: greeting.token,
      payloadDigest: 'isolated-greeting',
      kind: 'advance',
      content: { text: greeting.text },
      now
    });
    expect(result.outcome).toBe('accepted');
    await f.driver.query("UPDATE session_inputs SET status='rejected' WHERE session_id=?", [
      f.session.sessionId
    ]);
    expect(
      await f.companion.visit(f.actor, 'Asia/Shanghai', now, false, async () => false)
    ).toEqual(greeting);
    expect(await f.companion.visit(f.actor, 'Asia/Shanghai', now, true, async () => false)).toEqual(
      greeting
    );
    expect(await f.count()).toBe(1);
    const retried = await f.companion.visit(f.actor, 'Asia/Shanghai', now, true, async () => true);
    expect(retried?.token).not.toBe(greeting.token);
    expect(retried?.afterInputSeq).toBe(1);
    expect(await f.count()).toBe(2);
  } finally {
    f.driver.close();
  }
});
