/**
 * R38 (EC-06b cloud target anchor — session fact mapping).
 *
 * A01 ruling 2026-10-18 §三.2 (contract: `sessionRef` is the session id
 * visible INSIDE the order's tenant):
 *
 *   - missing / non-open / agent-owned ⇒ null (the caller turns that into a
 *     durable `authority_ceiling` refusal);
 *   - `human` ⇒ `user`, `service` ⇒ `service`, each written explicitly — no
 *     "anything but agent is a user" fallback;
 *   - a read failure propagates unchanged; it must never collapse into null
 *     (that would turn a transient `unavailable` into a permanent refusal);
 *   - the resolver reads only the target tenant's own facts: the store is
 *     asked with `{tenantId}` and the order's session id, nothing else.
 *
 * WRITTEN, NOT RUN — executed in the unified verification phase (A05).
 */
import { describe, expect, it } from 'vitest';
import {
  resolveDelegationSessionAnchor,
  type SessionRecord,
  type SessionStore
} from '@keeco/session';

const TENANT = 'tenant-target';

const record = (overrides: Partial<SessionRecord> = {}): SessionRecord =>
  ({
    id: 'ses-1',
    tenantId: TENANT,
    workspaceId: 'ws-1',
    ownerType: 'human',
    ownerId: 'owner-1',
    lifecycle: 'open',
    ...overrides
  }) as SessionRecord;

const storeOf = (
  answer: (scope: { tenantId: string }, sessionId: string) => Promise<SessionRecord | null>
): {
  store: Pick<SessionStore, 'getSession'>;
  calls: Array<{ scope: { tenantId: string }; id: string }>;
} => {
  const calls: Array<{ scope: { tenantId: string }; id: string }> = [];
  return {
    calls,
    store: {
      async getSession(scope, sessionId) {
        calls.push({ scope, id: sessionId });
        return answer(scope, sessionId);
      }
    }
  };
};

const input = { tenantId: TENANT, sessionRef: 'ses-1' };

describe('resolveDelegationSessionAnchor', () => {
  it('maps an open human-owned session to a user anchor', async () => {
    const { store, calls } = storeOf(async () => record());
    await expect(resolveDelegationSessionAnchor(store, input)).resolves.toEqual({
      tenantId: TENANT,
      workspaceId: 'ws-1',
      subject: { kind: 'user', id: 'owner-1' }
    });
    expect(calls).toEqual([{ scope: { tenantId: TENANT }, id: 'ses-1' }]);
  });

  it('maps an open service-owned session to a service anchor', async () => {
    const { store } = storeOf(async () => record({ ownerType: 'service', ownerId: 'svc-1' }));
    await expect(resolveDelegationSessionAnchor(store, input)).resolves.toMatchObject({
      subject: { kind: 'service', id: 'svc-1' }
    });
  });

  it('returns null for an agent-owned session even though it is readable', async () => {
    const { store } = storeOf(async () => record({ ownerType: 'agent', ownerId: 'agent-1' }));
    await expect(resolveDelegationSessionAnchor(store, input)).resolves.toBeNull();
  });

  it.each(['archived', 'tombstoned'] as const)(
    'returns null for a %s session',
    async (lifecycle) => {
      const { store } = storeOf(async () => record({ lifecycle }));
      await expect(resolveDelegationSessionAnchor(store, input)).resolves.toBeNull();
    }
  );

  it('returns null when the target tenant has no such session', async () => {
    const { store } = storeOf(async () => null);
    await expect(resolveDelegationSessionAnchor(store, input)).resolves.toBeNull();
  });

  it('propagates a read failure unchanged instead of swallowing it as null', async () => {
    const failure = new Error('connection reset');
    const { store } = storeOf(async () => {
      throw failure;
    });
    await expect(resolveDelegationSessionAnchor(store, input)).rejects.toBe(failure);
  });

  it('anchors on the resolved session tenant and workspace, not the input copy', async () => {
    const { store } = storeOf(async () =>
      record({ tenantId: 'tenant-other', workspaceId: 'ws-9' })
    );
    await expect(
      resolveDelegationSessionAnchor(store, { tenantId: 'tenant-other', sessionRef: 'ses-1' })
    ).resolves.toEqual({
      tenantId: 'tenant-other',
      workspaceId: 'ws-9',
      subject: { kind: 'user', id: 'owner-1' }
    });
  });
});
