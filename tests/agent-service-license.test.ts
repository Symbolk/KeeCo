import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteAuthorizationAuditStore } from '@keeco/identity';
import { SqliteAgentPlatformStore } from '@keeco/agent-platform';
import { serviceLicenseContract, licenseFixture } from './helpers/agent-service-license.js';
import { serviceLicenseDelegationContract } from './helpers/agent-service-license-delegation.js';
async function world() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-service-license-')),
    path = join(root, 'data.sqlite');
  let db = await SqliteDatabase.open(path);
  return {
    db,
    store: await SqliteAgentPlatformStore.open(db),
    audit: await SqliteAuthorizationAuditStore.open(db),
    async reopen() {
      await db.close();
      db = await SqliteDatabase.open(path);
      return {
        store: await SqliteAgentPlatformStore.open(db),
        audit: await SqliteAuthorizationAuditStore.open(db)
      };
    },
    async close() {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  };
}
serviceLicenseContract(world);
serviceLicenseDelegationContract(world);
it('keeps both replacement records invisible when the SQLite checkpoint commit fails', async () => {
  const w = await world();
  try {
    const f = await licenseFixture(w);
    const old = await f.service.issue(f.principal, f.input);
    const command = {
      ...f.input,
      idempotencyKey: newEntityId(),
      supersedes: { id: old.id, contentDigest: old.contentDigest }
    };
    await w.db.query(
      "CREATE TRIGGER reject_replacement BEFORE UPDATE ON agent_platform_state BEGIN SELECT RAISE(ABORT, 'checkpoint unavailable'); END"
    );
    await expect(f.service.issue(f.principal, command)).rejects.toThrow('checkpoint unavailable');
    expect(
      await w.store.findServiceLicenseByKey(f.scope.tenantId, command.idempotencyKey)
    ).toBeNull();
    expect(await w.store.getServiceLicenseRevocation(f.scope.tenantId, old.id)).toBeNull();
    expect((await f.service.authorizeUse(f.customer, f.scope.tenantId, old.id, f.use)).effect).toBe(
      'allow'
    );
    await w.db.query('DROP TRIGGER reject_replacement');
    const next = await f.service.issue(f.principal, command);
    const reopened = await w.reopen();
    expect(await reopened.store.getServiceLicense(f.scope.tenantId, next.id)).toEqual(next);
    expect(
      (await reopened.store.getServiceLicenseRevocation(f.scope.tenantId, old.id))?.replacement?.id
    ).toBe(next.id);
  } finally {
    await w.close();
  }
});
