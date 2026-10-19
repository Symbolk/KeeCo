import { describe, expect, it } from 'vitest';
import {
  InMemoryEnterpriseAttachEndpointStore,
  type EnterpriseAttachEndpointStore
} from '@keeco/interaction-runtime';
import { createEnterpriseAttachResolver } from '../../apps/api/src/interaction-enterprise.js';

/**
 * WP12 step 1 unit truths — the enterprise attach overlay's resolution
 * matrix and the registry store semantics, with a stub identity-contexts
 * source (the PG suite proves the live-membership SQL behind it). What must
 * hold (A23): membership is the sole entitlement, exactly one active match
 * resolves, two matches is an honest ambiguity, revoked rows disappear from
 * resolution while keeping their history, and a ref outside the caller's
 * enterprises never resolves.
 */

const ACCOUNT = 'acct_ent_unit';

const contextsOf = (tenantIds: string[]) => async () =>
  tenantIds.map((tenantId) => ({
    tenantId,
    kind: 'organization' as const,
    name: `org ${tenantId}`
  }));

async function seededStore(): Promise<EnterpriseAttachEndpointStore> {
  const store = new InMemoryEnterpriseAttachEndpointStore();
  for (const [tenantId, ref, url] of [
    ['org-a', 'company-browser', 'http://127.0.0.1:9222'],
    ['org-a', 'lab-browser', 'ws://127.0.0.1:9333'],
    ['org-b', 'company-browser', 'http://127.0.0.1:9444'],
    ['org-c', 'other-browser', 'http://127.0.0.1:9555']
  ] as const) {
    const result = await store.register({
      tenantId,
      ref,
      url,
      createdByAccountId: 'acct_admin',
      now: '2026-10-16T00:00:00.000Z'
    });
    if (!result.registered) throw new Error(`seed register failed: ${ref}`);
  }
  return store;
}

const resolverOver = async (tenantIds: string[]) => {
  const store = await seededStore();
  return {
    store,
    resolver: createEnterpriseAttachResolver({ contextsOfAccount: contextsOf(tenantIds), store })
  };
};

describe('enterprise attach resolver (WP12 step 1, A23)', () => {
  it('resolves exactly one active match among the caller enterprises', async () => {
    const { resolver, store } = await resolverOver(['org-a']);
    const resolved = await resolver.resolve({ accountId: ACCOUNT, ref: 'company-browser' });
    // The endpoint carries its authoritative entity identity (the seal the
    // use-boundary recheck quotes) next to the connection URL.
    const row = (await store.listActive(['org-a'])).find(
      (endpoint) => endpoint.ref === 'company-browser'
    )!;
    expect(resolved).toEqual({
      endpoint: {
        ref: 'company-browser',
        url: 'http://127.0.0.1:9222',
        endpointId: row.id,
        tenantId: 'org-a'
      },
      ambiguous: false
    });
  });

  it('misses when the caller has no enterprise contexts (left everywhere)', async () => {
    const { resolver } = await resolverOver([]);
    const resolved = await resolver.resolve({ accountId: ACCOUNT, ref: 'company-browser' });
    expect(resolved.endpoint).toBeNull();
    expect(resolved.ambiguous).toBe(false);
  });

  it('misses when the endpoint belongs to a tenant the caller is not in', async () => {
    const { resolver } = await resolverOver(['org-a']);
    const resolved = await resolver.resolve({ accountId: ACCOUNT, ref: 'other-browser' });
    expect(resolved.endpoint).toBeNull();
  });

  it('refuses honestly when two of the caller enterprises share the ref', async () => {
    const { resolver } = await resolverOver(['org-a', 'org-b']);
    const resolved = await resolver.resolve({ accountId: ACCOUNT, ref: 'company-browser' });
    expect(resolved.endpoint).toBeNull();
    expect(resolved.ambiguous).toBe(true);
  });

  it('drops a revoked endpoint from resolution immediately', async () => {
    const { store, resolver } = await resolverOver(['org-a']);
    const active = await store.listActive(['org-a']);
    const target = active.find((endpoint) => endpoint.ref === 'company-browser')!;
    const revoked = await store.revoke({
      tenantId: 'org-a',
      id: target.id,
      now: '2026-10-16T01:00:00.000Z'
    });
    expect(revoked?.revokedAt).toBe('2026-10-16T01:00:00.000Z');
    const resolved = await resolver.resolve({ accountId: ACCOUNT, ref: 'company-browser' });
    expect(resolved.endpoint).toBeNull();
    expect(resolved.ambiguous).toBe(false);
  });
});

describe('enterprise attach endpoint store (registry semantics)', () => {
  it('refuses a duplicate ACTIVE ref in one tenant, but re-registers after revocation', async () => {
    const store = await seededStore();
    const duplicate = await store.register({
      tenantId: 'org-a',
      ref: 'company-browser',
      url: 'http://127.0.0.1:9999',
      createdByAccountId: 'acct_admin'
    });
    expect(duplicate).toEqual({ registered: false, reason: 'duplicate_ref' });

    const active = await store.listActive(['org-a']);
    const target = active.find((endpoint) => endpoint.ref === 'company-browser')!;
    await store.revoke({ tenantId: 'org-a', id: target.id });
    const reRegistered = await store.register({
      tenantId: 'org-a',
      ref: 'company-browser',
      url: 'http://127.0.0.1:9999',
      createdByAccountId: 'acct_admin_two'
    });
    expect(reRegistered.registered).toBe(true);
    if (!reRegistered.registered) throw new Error('unreachable');

    // History is kept: the revoked row AND the fresh row both list, exactly
    // one is active.
    const all = await store.list('org-a');
    expect(all.filter((endpoint) => endpoint.ref === 'company-browser')).toHaveLength(2);
    expect(
      all.filter((endpoint) => endpoint.ref === 'company-browser' && endpoint.revokedAt === null)
    ).toHaveLength(1);
    const activeAfter = await store.listActive(['org-a']);
    const live = activeAfter.find((endpoint) => endpoint.ref === 'company-browser')!;
    expect(live.url).toBe('http://127.0.0.1:9999');
    expect(live.createdByAccountId).toBe('acct_admin_two');
  });

  it('revoking is tenant-scoped: a foreign id answers null and revokes nothing', async () => {
    const store = await seededStore();
    const active = await store.listActive(['org-a']);
    const target = active.find((endpoint) => endpoint.ref === 'lab-browser')!;
    const foreign = await store.revoke({ tenantId: 'org-b', id: target.id });
    expect(foreign).toBeNull();
    expect(
      (await store.listActive(['org-a'])).some((endpoint) => endpoint.ref === 'lab-browser')
    ).toBe(true);
  });
});
