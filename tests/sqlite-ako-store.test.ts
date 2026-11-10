import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import type { SkillUpgradeRequest } from '@keeco/plugins/builtin/skills';
import { SqliteAkoStore } from '../apps/api/src/local-ako-store.js';
it('persists AKO owner scopes and fences promotion claims across SQLite reopen', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-ako-store-'));
  let db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  try {
    let store = await SqliteAkoStore.open(db);
    const now = new Date().toISOString();
    const request: SkillUpgradeRequest = {
      id: newEntityId(),
      tenantId: newEntityId(),
      sessionId: newEntityId(),
      requestedBy: newEntityId(),
      reportId: newEntityId(),
      candidateId: newEntityId(),
      baseRevisionId: newEntityId(),
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
      promotionLeaseUntil: null,
      promotionClaimId: null,
      revisionId: null,
      createdAt: now
    };
    await store.saveUpgrade(request);
    await Promise.all([
      store.decideUpgrade({
        tenantId: request.tenantId,
        id: request.id,
        decidedBy: request.requestedBy,
        status: 'approved',
        decidedAt: now
      }),
      store.decideUpgrade({
        tenantId: request.tenantId,
        id: request.id,
        decidedBy: request.requestedBy,
        status: 'approved',
        decidedAt: now
      })
    ]);
    const claim = {
      tenantId: request.tenantId,
      id: request.id,
      claimId: newEntityId(),
      now,
      leaseUntil: new Date(Date.now() + 30000).toISOString()
    };
    const first = await store.claimUpgrade(claim);
    expect(first?.promotionClaimId).toBe(claim.claimId);
    const denied = await store.claimUpgrade({ ...claim, claimId: newEntityId() });
    expect(denied?.promotionClaimId).toBe(claim.claimId);
    await db.close();
    db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
    store = await SqliteAkoStore.open(db);
    expect(await store.getUpgrade(newEntityId(), request.id)).toBeNull();
    expect(
      (
        await store.finishUpgrade({
          ...claim,
          claimId: newEntityId(),
          status: 'published',
          revisionId: newEntityId()
        })
      )?.status
    ).toBe('publishing');
    const revisionId = newEntityId();
    expect(await store.finishUpgrade({ ...claim, status: 'published', revisionId })).toMatchObject({
      status: 'published',
      revisionId,
      promotionClaimId: null
    });
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
