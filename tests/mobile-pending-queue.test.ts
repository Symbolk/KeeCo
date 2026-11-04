import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import {
  MobileSendFailure,
  createMobilePendingQueue,
  mobilePendingWriteLabel,
  type MobilePendingWrite,
  type MobilePendingWriteStore
} from '../apps/mobile/src/index.js';
import { MobilePendingWriteSqliteStore } from '../apps/mobile/host/pending-queue-sqlite.js';
import { MobileSqliteDriver } from '../apps/mobile/host/sqlite-driver.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * M1 offline write queue (A05 host side).
 *
 * The engine assertions pin the rules the README states, and the SQLite store
 * assertions pin what a restart must preserve: order, attempts and quarantine
 * state, read back exactly as written. Sources only — nothing here runs during
 * development.
 *
 * `NodeSqliteBinding` is the shared TEST ADAPTER from
 * `tests/helpers/mobile-sqlite-binding.ts`; a native shell supplies its own.
 */

class MemoryStore implements MobilePendingWriteStore {
  readonly entries: MobilePendingWrite[] = [];

  async list(): Promise<readonly MobilePendingWrite[]> {
    return this.entries.map((entry) => ({ ...entry }));
  }

  async append(entry: MobilePendingWrite): Promise<void> {
    if (this.entries.some((candidate) => candidate.id === entry.id)) {
      throw new Error(`duplicate pending write ${entry.id}`);
    }
    this.entries.push({ ...entry });
  }

  async update(entry: MobilePendingWrite): Promise<void> {
    const index = this.entries.findIndex((candidate) => candidate.id === entry.id);
    if (index < 0) throw new Error(`missing pending write ${entry.id}`);
    this.entries[index] = { ...entry };
  }

  async remove(id: string): Promise<void> {
    const index = this.entries.findIndex((candidate) => candidate.id === id);
    if (index >= 0) this.entries.splice(index, 1);
  }
}

interface SentRecord {
  id: string;
  key: string;
}

function harness(
  behaviours: Record<string, Error | undefined> = {},
  overrides: { maxEntries?: number; maxBytes?: number; online?: boolean } = {}
) {
  const store = new MemoryStore();
  const sent: SentRecord[] = [];
  let online = overrides.online ?? true;
  let clock = 1000;
  const queue = createMobilePendingQueue({
    store,
    now: () => clock,
    online: () => online,
    ...(overrides.maxEntries === undefined ? {} : { maxEntries: overrides.maxEntries }),
    ...(overrides.maxBytes === undefined ? {} : { maxBytes: overrides.maxBytes }),
    writer: {
      async send(entry) {
        const behaviour = behaviours[entry.id];
        if (behaviour !== undefined) throw behaviour;
        sent.push({ id: entry.id, key: entry.key });
      }
    }
  });
  return {
    store,
    sent,
    queue,
    tick: (ms: number) => {
      clock += ms;
    },
    setOnline: (value: boolean) => {
      online = value;
    }
  };
}

const enqueue = (queue: ReturnType<typeof harness>['queue'], id: string, createdAt: number) =>
  queue.enqueue({ id, key: `key-${id}`, target: 'sessions', body: `body-${id}`, createdAt });

describe('data: mobile pending queue engine', () => {
  it('sends strictly FIFO by append order despite a clock reversal and never at enqueue time', async () => {
    const { queue, sent, store } = harness();
    await enqueue(queue, 'b', 2);
    await enqueue(queue, 'a', 1);
    await enqueue(queue, 'c', 2);
    expect(sent).toEqual([]);
    expect(store.entries).toHaveLength(3);

    const outcome = await queue.drain();
    expect(outcome).toEqual({ state: 'drained', sent: 3, remaining: 0, quarantined: 0 });
    expect(sent.map((record) => record.id)).toEqual(['b', 'a', 'c']);
    expect(sent.map((record) => record.key)).toEqual(['key-b', 'key-a', 'key-c']);
    expect(store.entries).toEqual([]);
  });

  it('treats a replayed enqueue as a no-op but refuses a changed identity', async () => {
    const { queue, store } = harness();
    const first = await enqueue(queue, 'a', 1);
    expect(first).toMatchObject({ ok: true, duplicate: false });

    const replay = await enqueue(queue, 'a', 1);
    expect(replay).toMatchObject({ ok: true, duplicate: true });
    expect(store.entries).toHaveLength(1);

    const changed = await queue.enqueue({
      id: 'a',
      key: 'key-a',
      target: 'sessions',
      body: 'different',
      createdAt: 1
    });
    expect(changed).toMatchObject({ ok: false, reason: 'mobile_queue_identity_conflict' });
    expect(store.entries[0]?.body).toBe('body-a');
  });

  it('refuses malformed entries without touching the store', async () => {
    const { queue, store } = harness();
    const empty = await queue.enqueue({ id: '', key: 'k', target: 't', body: 'b' });
    expect(empty).toMatchObject({ ok: false, reason: 'mobile_queue_invalid_entry' });
    const longTarget = await queue.enqueue({
      id: 'a',
      key: 'k',
      target: 'x'.repeat(201),
      body: 'b'
    });
    expect(longTarget).toMatchObject({ ok: false, reason: 'mobile_queue_invalid_entry' });
    expect(store.entries).toEqual([]);
  });

  it('refuses when full instead of evicting a write the user already made', async () => {
    const { queue, store } = harness({}, { maxEntries: 2 });
    await enqueue(queue, 'a', 1);
    await enqueue(queue, 'b', 2);
    const third = await enqueue(queue, 'c', 3);
    expect(third).toMatchObject({ ok: false, reason: 'mobile_queue_full' });
    expect(store.entries.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('bounds total body bytes and counts a single oversized write', async () => {
    const { queue } = harness({}, { maxBytes: 10 });
    const oversized = await queue.enqueue({ id: 'a', key: 'k', target: 't', body: 'x'.repeat(11) });
    expect(oversized).toMatchObject({ ok: false, reason: 'mobile_queue_full' });
    expect(
      await queue.enqueue({ id: 'b', key: 'k', target: 't', body: 'y'.repeat(7) })
    ).toMatchObject({ ok: true });
    expect(
      await queue.enqueue({ id: 'c', key: 'k', target: 't', body: 'z'.repeat(4) })
    ).toMatchObject({ ok: false, reason: 'mobile_queue_full' });
  });

  it('drains nothing while offline and keeps every entry', async () => {
    const { queue, store, setOnline } = harness({}, { online: false });
    await enqueue(queue, 'a', 1);
    expect(await queue.drain()).toEqual({ state: 'offline', pending: 1, quarantined: 0 });
    expect(store.entries).toHaveLength(1);

    setOnline(true);
    expect((await queue.drain()).state).toBe('drained');
    expect(store.entries).toEqual([]);
  });

  it('halts on a transient failure, keeps order, and counts the attempt', async () => {
    const { queue, store, sent } = harness({
      b: new MobileSendFailure('transient', 'mobile_network_unreachable')
    });
    await enqueue(queue, 'a', 1);
    await enqueue(queue, 'b', 2);
    await enqueue(queue, 'c', 3);

    const outcome = await queue.drain();
    expect(outcome).toEqual({
      state: 'halted',
      sent: 1,
      remaining: 2,
      quarantined: 0,
      code: 'mobile_network_unreachable'
    });
    expect(sent.map((record) => record.id)).toEqual(['a']);
    expect(store.entries.map((entry) => [entry.id, entry.attempts, entry.state])).toEqual([
      ['b', 1, 'pending'],
      ['c', 0, 'pending']
    ]);
  });

  it('treats an unclassified throw as transient rather than stopping a write', async () => {
    const { queue, store } = harness({ a: new Error('socket hang up') });
    await enqueue(queue, 'a', 1);
    const outcome = await queue.drain();
    expect(outcome).toMatchObject({ state: 'halted', code: 'mobile_send_failed' });
    expect(store.entries[0]).toMatchObject({ state: 'pending', attempts: 1 });
  });

  it('quarantines a terminal refusal, stops the drain, and never drops it', async () => {
    const { queue, store, sent } = harness({
      b: new MobileSendFailure('terminal', 'mobile_write_forbidden')
    });
    await enqueue(queue, 'a', 1);
    await enqueue(queue, 'b', 2);
    await enqueue(queue, 'c', 3);

    const outcome = await queue.drain();
    expect(outcome).toEqual({
      state: 'quarantined',
      sent: 1,
      remaining: 1,
      quarantined: 1,
      code: 'mobile_write_forbidden',
      id: 'b'
    });
    expect(sent.map((record) => record.id)).toEqual(['a']);
    expect(store.entries).toEqual([
      expect.objectContaining({ id: 'b', state: 'quarantined', attempts: 1 }),
      expect.objectContaining({ id: 'c', state: 'pending', attempts: 0 })
    ]);
    expect(store.entries[0]?.quarantine).toEqual({ reason: 'mobile_write_forbidden', at: 1000 });
  });

  it('keeps an already-quarantined head as a barrier until explicitly resolved', async () => {
    const { queue, store, sent } = harness({
      a: new MobileSendFailure('terminal', 'mobile_write_forbidden')
    });
    await enqueue(queue, 'a', 1);
    await enqueue(queue, 'b', 2);
    expect((await queue.drain()).state).toBe('quarantined');

    // The sender would now accept everything, but 'a' must still not be sent.
    const outcome = await queue.drain();
    expect(outcome).toEqual({
      state: 'quarantined',
      sent: 0,
      remaining: 1,
      quarantined: 1,
      code: 'mobile_write_forbidden',
      id: 'a'
    });
    expect(sent).toEqual([]);
    expect(store.entries.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('resolves a quarantine only on an explicit host decision', async () => {
    const { queue, store } = harness({
      a: new MobileSendFailure('terminal', 'mobile_write_forbidden')
    });
    await enqueue(queue, 'a', 1);
    await queue.drain();

    expect(await queue.resolve('missing', 'retry')).toBeUndefined();

    const retried = await queue.resolve('a', 'retry');
    expect(retried).toMatchObject({ id: 'a', state: 'pending', quarantine: null, attempts: 0 });
    expect(store.entries[0]).toMatchObject({ state: 'pending', attempts: 0 });

    expect(await queue.resolve('a', 'discard')).toMatchObject({ id: 'a' });
    expect(store.entries).toEqual([]);
  });

  it('runs one drain at a time even when callers overlap', async () => {
    const store = new MemoryStore();
    const sent: string[] = [];
    let release: (() => void) | undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queue = createMobilePendingQueue({
      store,
      now: () => 1000,
      online: () => true,
      writer: {
        async send(entry) {
          await blocked;
          sent.push(entry.id);
        }
      }
    });
    await enqueue(queue, 'a', 1);

    const first = queue.drain();
    const second = queue.drain();
    release?.();
    const [left, right] = await Promise.all([first, second]);
    expect(left).toBe(right);
    expect(sent).toEqual(['a']);
  });

  it('reports a write that arrives mid-drain instead of claiming an empty queue', async () => {
    const store = new MemoryStore();
    const queue = createMobilePendingQueue({
      store,
      now: () => 1000,
      online: () => true,
      writer: {
        async send(entry) {
          // `enqueue` is not blocked by the single-flight drain: a screen can
          // append while the pass is sending. That write is not in the
          // snapshot, so the outcome must not say `drained`.
          if (entry.id !== 'a') return;
          const added = await queue.enqueue({
            id: 'late',
            key: 'key-late',
            target: 'drafts',
            body: 'body-late',
            createdAt: 2
          });
          expect(added).toMatchObject({ ok: true, duplicate: false });
        }
      }
    });
    await enqueue(queue, 'a', 1);

    expect(await queue.drain()).toEqual({
      state: 'halted',
      sent: 1,
      remaining: 1,
      quarantined: 0,
      code: 'mobile_queue_entries_added'
    });
    expect(store.entries.map((entry) => [entry.id, entry.state])).toEqual([['late', 'pending']]);

    // The late write stays queued and goes out on the next pass, in its turn.
    expect(await queue.drain()).toEqual({
      state: 'drained',
      sent: 1,
      remaining: 0,
      quarantined: 0
    });
    expect(store.entries).toEqual([]);
  });

  it('labels a quarantined write as needing a decision, never as synced', () => {
    const base: MobilePendingWrite = {
      id: 'a',
      key: 'k',
      target: 't',
      body: 'b',
      createdAt: 1,
      attempts: 0,
      state: 'pending',
      quarantine: null
    };
    expect(mobilePendingWriteLabel(base)).toEqual({ label: '待同步', tone: 'pending' });
    expect(mobilePendingWriteLabel({ ...base, attempts: 2 })).toEqual({
      label: '待同步 · 已重试 2 次',
      tone: 'pending'
    });
    expect(
      mobilePendingWriteLabel({
        ...base,
        state: 'quarantined',
        quarantine: { reason: 'mobile_write_forbidden', at: 1 }
      })
    ).toEqual({ label: '未同步 · 需要处理（mobile_write_forbidden）', tone: 'failed' });
  });
});

async function openStore(): Promise<{
  store: MobilePendingWriteSqliteStore;
  reopen: () => Promise<MobilePendingWriteSqliteStore>;
  cleanup: () => Promise<void>;
}> {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-queue-'));
  const path = join(directory, 'keeco.sqlite3');
  let database = new DatabaseSync(path);
  let driver = MobileSqliteDriver.open(new NodeSqliteBinding(path, database));
  const store = await MobilePendingWriteSqliteStore.open(driver);
  return {
    store,
    async reopen() {
      await driver.close();
      database = new DatabaseSync(path);
      driver = MobileSqliteDriver.open(new NodeSqliteBinding(path, database));
      return MobilePendingWriteSqliteStore.open(driver);
    },
    async cleanup() {
      try {
        await driver.close();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  };
}

describe('data: mobile pending queue sqlite store', () => {
  it('survives a restart with order, attempts and quarantine preserved', async () => {
    const handle = await openStore();
    try {
      const queue = createMobilePendingQueue({
        store: handle.store,
        now: () => 5000,
        online: () => true,
        writer: {
          async send(entry) {
            if (entry.id === 'b') throw new MobileSendFailure('terminal', 'mobile_write_forbidden');
            if (entry.id === 'c') throw new MobileSendFailure('transient', 'mobile_offline');
          }
        }
      });
      await queue.enqueue({ id: 'a', key: 'k-a', target: 't', body: 'A', createdAt: 30 });
      await queue.enqueue({ id: 'b', key: 'k-b', target: 't', body: 'B', createdAt: 10 });
      await queue.enqueue({ id: 'c', key: 'k-c', target: 't', body: 'C', createdAt: 20 });
      // Append order is authoritative even though b's wall clock is earlier.
      expect(await queue.drain()).toEqual({
        state: 'quarantined',
        sent: 1,
        remaining: 1,
        quarantined: 1,
        code: 'mobile_write_forbidden',
        id: 'b'
      });

      const reopened = await handle.reopen();
      const rows = await reopened.list();
      expect(rows.map((entry) => entry.id)).toEqual(['b', 'c']);
      expect(rows[0]).toMatchObject({
        id: 'b',
        state: 'quarantined',
        attempts: 1,
        quarantine: { reason: 'mobile_write_forbidden', at: 5000 }
      });
      expect(rows[1]).toMatchObject({ id: 'c', state: 'pending', attempts: 0, quarantine: null });

      // Resuming after restart: the quarantine still blocks, nothing is resent.
      const resumed = createMobilePendingQueue({
        store: reopened,
        now: () => 6000,
        online: () => true,
        writer: {
          async send(entry) {
            if (entry.id === 'c') throw new MobileSendFailure('transient', 'mobile_offline');
          }
        }
      });
      expect(await resumed.drain()).toEqual({
        state: 'quarantined',
        sent: 0,
        remaining: 1,
        quarantined: 1,
        code: 'mobile_write_forbidden',
        id: 'b'
      });
      expect((await reopened.list()).map((entry) => entry.id)).toEqual(['b', 'c']);
    } finally {
      await handle.cleanup();
    }
  });

  it('refuses to update a row another drain already removed', async () => {
    const handle = await openStore();
    try {
      await handle.store.append({
        id: 'a',
        key: 'k',
        target: 't',
        body: 'A',
        createdAt: 1,
        attempts: 0,
        state: 'pending',
        quarantine: null
      });
      await handle.store.remove('a');
      let caught: unknown;
      try {
        await handle.store.update({
          id: 'a',
          key: 'k',
          target: 't',
          body: 'A',
          createdAt: 1,
          attempts: 1,
          state: 'pending',
          quarantine: null
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ code: 'sqlite_compare_and_swap_failed' });
      expect(await handle.store.list()).toEqual([]);
    } finally {
      await handle.cleanup();
    }
  });

  it('round-trips 8-bit-unsafe text byte for byte', async () => {
    const handle = await openStore();
    try {
      const body = JSON.stringify({ title: '草稿 · 未同步', note: 'emoji 🙂 and "quotes"' });
      await handle.store.append({
        id: 'a',
        key: 'k',
        target: 'drafts',
        body,
        createdAt: 1,
        attempts: 0,
        state: 'pending',
        quarantine: null
      });
      const [row] = await handle.store.list();
      expect(row?.body).toBe(body);
    } finally {
      await handle.cleanup();
    }
  });
});

it('bounds transient retries and serializes concurrent capacity reservations', async () => {
  const { queue, store } = harness(
    { a: new MobileSendFailure('transient', 'offline') },
    { maxEntries: 1 }
  );
  const accepted = await Promise.all([enqueue(queue, 'a', 2), enqueue(queue, 'b', 1)]);
  expect(accepted.filter((result) => result.ok)).toHaveLength(1);
  expect(store.entries).toHaveLength(1);
  for (let attempt = 0; attempt < 4; attempt++) expect((await queue.drain()).state).toBe('halted');
  expect(await queue.drain()).toMatchObject({
    state: 'quarantined',
    code: 'mobile_queue_retry_exhausted',
    id: 'a'
  });
  expect(await queue.drain()).toMatchObject({ state: 'quarantined', sent: 0 });
});
