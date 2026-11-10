import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { externalAgentProviderSchema, type ExternalAgentActivity } from '@keeco/contracts';
import { SqliteDatabase } from '@keeco/storage/local';
import { openExternalAgentStore } from '../packages/plugins/src/builtin/external-agents/store.js';
import { ActivityPublisher } from '../packages/plugins/src/builtin/external-agents/activity-publisher.js';
const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const value = (text: string): ExternalAgentActivity => ({
  threadId: 'external-thread',
  turnId: 'external-turn',
  itemRef: 'same-item',
  kind: 'message',
  status: 'running',
  text
});
async function world() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-activity-test-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  cleanup.push(() => db.close());
  await ensureTestLocalOwner(db);
  return { db, store: await openExternalAgentStore(db) };
}
it('isolates matching protocol references across all providers, sessions and turns, and restores unfinished facts honestly', async () => {
  const { db, store } = await world();
  const session = newEntityId(),
    other = newEntityId();
  const ids = new Set<string>();
  for (const provider of externalAgentProviderSchema.options) {
    const owner = store.forProvider(provider);
    const first = await owner.saveActivity(session, null, value(provider));
    ids.add(first.id);
    await owner.saveActivity(other, null, value('other session'));
    await owner.saveActivity(session, null, {
      ...value('other turn'),
      turnId: 'other',
      status: 'succeeded'
    });
    expect((await owner.activities(session)).map((x) => x.value.text)).toEqual([
      provider,
      'other turn'
    ]);
  }
  expect(ids.size).toBe(externalAgentProviderSchema.options.length);
  const restarted = await openExternalAgentStore(db);
  for (const provider of externalAgentProviderSchema.options) {
    const snapshots = await restarted.forProvider(provider).activities(session);
    expect(ids.has(snapshots[0]!.id)).toBe(true);
    expect(snapshots[0]).toMatchObject({ revision: 2, value: { status: 'unknown' } });
    expect(snapshots[1]!.value.status).toBe('succeeded');
  }
});
it('coalesces snapshots and serializes persistence before presentation even when callbacks are slow', async () => {
  const { store } = await world();
  const session = newEntityId(),
    owner = store.forProvider('opencode');
  const delivered: string[] = [];
  const publisher = new ActivityPublisher(owner, session, newEntityId(), async (saved) => {
    expect((await owner.activities(session))[0]!.value.text).toBe(saved.value.text);
    await new Promise((done) => setTimeout(done, 10));
    delivered.push(saved.value.text!);
  });
  cleanup.push(() => publisher.close());
  publisher.push([value('a'), value('ab')]);
  const first = publisher.flush();
  publisher.push([{ ...value('abc'), status: 'succeeded' }]);
  await publisher.close();
  await first;
  expect(delivered).toEqual(['ab', 'abc']);
  expect(await owner.activities(session)).toHaveLength(1);
});
it('retains persisted data when projection fails and surfaces the failure at close', async () => {
  const { store } = await world();
  const session = newEntityId(),
    owner = store.forProvider('hermes-agent');
  const publisher = new ActivityPublisher(owner, session, newEntityId(), async () => {
    throw new Error('projection failed');
  });
  publisher.push([value('recoverable')]);
  await expect(publisher.close()).rejects.toThrow('projection failed');
  expect((await owner.activities(session))[0]!.value.text).toBe('recoverable');
});
