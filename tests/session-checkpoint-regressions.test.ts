import { describe, it, expect } from 'vitest';
import { serialize, deserialize } from 'node:v8';
import { newEntityId } from '@keeco/ids';
import {
  Session,
  SessionId,
  SessionLogOffset,
  interruptedTurnClosers,
  buildForkSeed,
  SessionSeq
} from '@keeco/harness/runtime/session';
import { ToolCallId } from '@keeco/harness/runtime/types';

describe('complete runtime checkpoint restore', () => {
  for (const count of [1_000, 10_000, 100_000])
    it(`restores ${count} facts without event revalidation and preserves absolute suffix positions`, async () => {
      const session = Session.create(SessionId(newEntityId()));
      for (let i = 0; i < count / 2; i++) {
        session.append('turn/start', { turn: i + 1 });
        session.append('turn/end', { turn: i + 1, reason: { kind: 'completed' } });
      }
      const bytes = session.checkpoint();
      const restored = Session.fromCheckpoint(
        session.id,
        bytes,
        session.header,
        session.inheritedEventCount
      );
      expect(restored.seq).toBe(count);
      expect(() => restored.snapshotEvents()).toThrow('session_history_requires_persistence');
      expect(restored.workingEvents()).toHaveLength(2);
      let reads = 0;
      restored.setArchiveReader(async (offset, limit) => {
        reads++;
        return session.snapshotEvents(SessionLogOffset(offset), SessionLogOffset(offset + limit));
      });
      expect(await restored.readHistory()).toEqual(session.snapshotEvents());
      expect(reads).toBeGreaterThan(0);
      expect(restored.append('turn/start', { turn: count / 2 + 1 }).seq).toBe(count);
      expect(() => restored.append('turn/start', { turn: 1 })).toThrow();
      expect(bytes.byteLength).toBeLessThan(4096);
    });
  it('keeps open step/tool invariants, crash repair and historical fork cuts exact', () => {
    const session = Session.create(SessionId(newEntityId()));
    session.append('turn/start', { turn: 1 });
    session.append('step/start', { turn: 1, step: 1 });
    session.append('tool/call', {
      turn: 1,
      step: 1,
      callId: ToolCallId(newEntityId()),
      name: 'test',
      arguments: '{}'
    });
    const restored = Session.fromCheckpoint(
      session.id,
      session.checkpoint(),
      session.header,
      SessionLogOffset(0)
    );
    expect(interruptedTurnClosers(restored.snapshotEvents()).map((e) => e.type)).toEqual(
      interruptedTurnClosers(session.snapshotEvents()).map((e) => e.type)
    );
    for (const event of interruptedTurnClosers(restored.snapshotEvents()))
      restored.adoptPersistedEvent(event);
    expect(restored.append('turn/start', { turn: 2 }).data.turn).toBe(2);
    expect(
      buildForkSeed(restored.snapshotEvents(), SessionSeq(2)).map((e) => [e.type, e.seq])
    ).toEqual(buildForkSeed(session.snapshotEvents(), SessionSeq(2)).map((e) => [e.type, e.seq]));
    expect(Object.isFrozen(restored.eventAt(SessionSeq(2)))).toBe(true);
  });
  it('restores header, route context and tool definitions before consuming a suffix', () => {
    const original = Session.create(SessionId(newEntityId()));
    original.append('turn/start', { turn: 1 });
    original.append('step/start', { turn: 1, step: 1 });
    original.append('request/context', { provider: 'test', model: 'first', contextWindow: 4096 });
    original.append('request/header', {
      reason: 'initial',
      header: {
        config: { provider: 'test', model: 'first' },
        tools: [{ name: 'read', description: 'read', parameters: { type: 'object' } }]
      }
    });
    const bytes = original.checkpoint();
    const restored = Session.fromCheckpoint(
      original.id,
      bytes,
      original.header,
      original.inheritedEventCount
    );
    expect(restored.requestHeader()).toEqual(original.requestHeader());
    expect(restored.requestContext()).toEqual(original.requestContext());
    expect(restored.toolHistory()).toEqual(original.toolHistory());
    restored.append('request/context', { provider: 'test', model: 'second' });
    expect(restored.requestContext()?.model).toBe('second');
    expect(original.requestContext()?.model).toBe('first');
  });
  it('rejects oversized events atomically and still permits terminal cleanup', () => {
    const session = Session.create(SessionId(newEntityId()));
    session.append('turn/start', { turn: 1 });
    session.append('step/start', { turn: 1, step: 1 });
    expect(() =>
      session.append('tool/call', {
        turn: 1,
        step: 1,
        callId: ToolCallId(newEntityId()),
        name: 'test',
        arguments: 'x'.repeat(16 * 1024 * 1024)
      })
    ).toThrow('session_event_memory_budget_exceeded');
    expect(session.seq).toBe(2);
    session.append('step/end', { turn: 1, step: 1 });
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });
    expect(session.seq).toBe(4);
  });
  it('refuses mismatched identity, version and invalid core cursor', () => {
    const session = Session.create(SessionId(newEntityId()));
    session.append('session/end-seed', {});
    const bytes = session.checkpoint();
    expect(() =>
      Session.fromCheckpoint(
        session.id,
        bytes,
        { ...session.header, id: SessionId(newEntityId()) },
        SessionLogOffset(0)
      )
    ).toThrow();
    const state = deserialize(bytes);
    state.version = 'old';
    expect(() =>
      Session.fromCheckpoint(session.id, serialize(state), session.header, SessionLogOffset(0))
    ).toThrow();
    state.version = 'keeco-session-state-v1';
    state.trace.lastSeq = 999;
    expect(() =>
      Session.fromCheckpoint(session.id, serialize(state), session.header, SessionLogOffset(0))
    ).toThrow();
  });
});

it('forks an archived boundary through the persistence reader without rehydrating the live history', async () => {
  const { Context } = await import('@keeco/cordis');
  const { SessionStore } = await import('@keeco/harness/runtime/session');
  const ctx = new Context();
  const store = new SessionStore(ctx);
  try {
    const source = store.create(SessionId(newEntityId()));
    for (let i = 0; i < 500; i++) {
      source.append('turn/start', { turn: i + 1 });
      source.append('turn/end', { turn: i + 1, reason: { kind: 'completed' } });
    }
    const canonical = source.snapshotEvents();
    source.setArchiveReader(async (offset, limit) => canonical.slice(offset, offset + limit));
    source.releaseCheckpointHistory(source.checkpoint());
    expect(source.workingEvents()).toHaveLength(2);
    const child = await store.forkStored(source, SessionSeq(5), SessionId(newEntityId()));
    expect(child.inheritedEventCount).toBe(6);
    expect(child.snapshotEvents().slice(0, 6)).toEqual(canonical.slice(0, 6));
    expect(source.workingEvents()).toHaveLength(2);
  } finally {
    await ctx.fiber.dispose();
  }
});
