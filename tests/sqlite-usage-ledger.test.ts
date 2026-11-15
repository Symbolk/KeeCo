import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage/local';
import { UsageOutboxFlusher, type UsageEventInput } from '@keeco/usage';
import { SqliteUsageStore, SqliteUsageOutbox } from '../apps/api/src/storage/usage-store-sqlite.js';
it('retains exact receipts across restart and fences competing outbox leases', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-usage-sqlite-'));
  let db: SqliteDatabase | undefined;
  try {
    db = await SqliteDatabase.open(join(directory, 'db.sqlite'));
    let ledger = await SqliteUsageStore.open(db);
    let outbox = new SqliteUsageOutbox(db);
    const input: UsageEventInput = {
      id: newEntityId(),
      tenantId: newEntityId(),
      requestId: newEntityId(),
      logicalRequestId: newEntityId(),
      attemptIndex: 2,
      measurements: [{ unit: 'image', quantity: '2' }],
      subjectUserId: newEntityId(),
      modelId: 'protocol-test',
      protocol: 'openai.chat',
      status: 'succeeded',
      usage: { promptTokens: 3, completionTokens: 4, totalTokens: 7 },
      costMicros: 9007199254740993n,
      costDecimal: '9007199254.740993000001',
      currency: 'CNY'
    };
    await outbox.enqueue(input, '2026-01-01T00:00:00.000Z');
    const first = (await outbox.claimDue(1, '2026-01-01T00:00:00.000Z', 1000))[0]!;
    expect(await outbox.claimDue(1, '2026-01-01T00:00:00.500Z', 1000)).toEqual([]);
    const second = (await outbox.claimDue(1, '2026-01-01T00:00:01.000Z', 1000))[0]!;
    expect(second.leaseToken).not.toBe(first.leaseToken);
    await outbox.markDelivered(first.id, first.leaseToken);
    expect(await outbox.pendingCount()).toBe(1);
    await outbox.markFailed(
      second.id,
      1,
      'record_failed',
      '2026-01-01T00:00:02.000Z',
      second.leaseToken
    );
    await db.close();
    db = await SqliteDatabase.open(join(directory, 'db.sqlite'));
    ledger = await SqliteUsageStore.open(db);
    outbox = new SqliteUsageOutbox(db);
    const flusher = new UsageOutboxFlusher(
      outbox,
      ledger,
      {},
      () => new Date('2026-01-01T00:00:03Z')
    );
    expect(await flusher.flushOnce()).toBe(1);
    await flusher.close();
    expect(await outbox.pendingCount()).toBe(0);
    expect((await ledger.list(input.tenantId))[0]).toMatchObject({
      costMicros: input.costMicros,
      costDecimal: input.costDecimal,
      usage: input.usage,
      logicalRequestId: input.logicalRequestId,
      attemptIndex: input.attemptIndex,
      measurements: input.measurements
    });
    expect(await ledger.record({ ...input, id: newEntityId(), costMicros: 1n })).toEqual({
      outcome: 'duplicate'
    });
    expect((await ledger.totals(input.tenantId)).requests).toBe(1);
    expect(await ledger.list(newEntityId())).toEqual([]);
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
