import { expect, it } from 'vitest';
import { InMemorySessionStore, createMemorySessionCore } from '@keeco/session';
import { isEntityId, newEntityId } from '@keeco/ids';

it('allocates one authoritative UUID v7 Session for simultaneous source retries', async () => {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const input = {
    tenantId: newEntityId(),
    workspaceId: 'isolated',
    ownerType: 'human' as const,
    ownerId: newEntityId(),
    sourceKind: 'agent-execution' as const,
    sourceId: 'same-source',
    title: 'Session admission',
    now: new Date()
  };
  const outcomes = await Promise.all(
    Array.from({ length: 20 }, () => store.ensureSessionByAlias(input))
  );
  expect(outcomes.filter((row) => row.created)).toHaveLength(1);
  const id = outcomes[0]!.session.id;
  expect(isEntityId(id)).toBe(true);
  expect(outcomes.every((row) => row.session.id === id)).toBe(true);
  expect(core.sessions.size).toBe(1);
  expect(core.aliases.size).toBe(1);
  expect(core.memberships.size).toBe(1);
  expect([...core.memberships.values()][0]).toMatchObject({
    sessionId: id,
    principalId: input.ownerId,
    role: 'owner'
  });
  const foreign = await store.ensureSessionByAlias({ ...input, tenantId: newEntityId() });
  expect(foreign.created).toBe(true);
  expect(foreign.session.id).not.toBe(id);
});
