import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { InMemoryEnterpriseDeviceStore } from '@keeco/interaction-node';

/**
 * WP12 step 1 设备 overlay — registry semantics (the PG twin runs in
 * enterprise-devices.pg.test.ts against the real 0267 DDL).
 *
 * Deliberate contrast with the attach registry: attach refs are model-quoted
 * aliases resolving to per-enterprise URLs (same ref in two enterprises is
 * an honest ambiguity); device eligibility is a capability GRANT over a node
 * identity, so the same node under two tenants is two valid rows — union,
 * nothing to refuse.
 */

const TENANT_A = newEntityId();
const TENANT_B = newEntityId();
const ADMIN = newEntityId();

describe('enterprise device registry (WP12 step 1, in-memory)', () => {
  it('registers, refuses a duplicate ACTIVE node, and revokes by node id', async () => {
    const store = new InMemoryEnterpriseDeviceStore();
    const node = newEntityId();
    const first = await store.register({
      tenantId: TENANT_A,
      nodeId: node,
      label: 'lab-mini-1',
      createdByAccountId: ADMIN
    });
    expect(first.registered).toBe(true);
    if (first.registered) {
      expect(first.record.nodeId).toBe(node);
      expect(first.record.label).toBe('lab-mini-1');
      expect(first.record.revokedAt).toBeNull();
    }

    const duplicate = await store.register({
      tenantId: TENANT_A,
      nodeId: node,
      createdByAccountId: ADMIN
    });
    expect(duplicate).toEqual({ registered: false, reason: 'duplicate_node' });

    // A different tenant may register the SAME node — union grant, both rows.
    const otherTenant = await store.register({
      tenantId: TENANT_B,
      nodeId: node,
      createdByAccountId: ADMIN
    });
    expect(otherTenant.registered).toBe(true);

    // Revocation keys on the (tenant, node) ACTIVE row.
    const revoked = await store.revoke({ tenantId: TENANT_A, nodeId: node });
    expect(revoked?.revokedAt).not.toBeNull();
    // Revoked twice: the inactive device is "not found" to the admin face.
    expect(await store.revoke({ tenantId: TENANT_A, nodeId: node })).toBeNull();
    // The other tenant's grant is untouched — revocation is per tenant.
    expect((await store.listActive([TENANT_B])).map((row) => row.nodeId)).toEqual([node]);
  });

  it('a revoked row keeps history and the node re-registers as a fresh row', async () => {
    const store = new InMemoryEnterpriseDeviceStore();
    const node = newEntityId();
    await store.register({ tenantId: TENANT_A, nodeId: node, createdByAccountId: ADMIN });
    await store.revoke({ tenantId: TENANT_A, nodeId: node });

    const reRegistered = await store.register({
      tenantId: TENANT_A,
      nodeId: node,
      label: 'back-again',
      createdByAccountId: ADMIN
    });
    expect(reRegistered.registered).toBe(true);

    const history = await store.list(TENANT_A);
    expect(history).toHaveLength(2);
    expect(history.filter((row) => row.revokedAt === null)).toHaveLength(1);
  });

  it('listActive is the caller live-tenant eligibility set', async () => {
    const store = new InMemoryEnterpriseDeviceStore();
    const nodeA = newEntityId();
    const nodeB = newEntityId();
    const nodeC = newEntityId();
    await store.register({ tenantId: TENANT_A, nodeId: nodeA, createdByAccountId: ADMIN });
    await store.register({ tenantId: TENANT_B, nodeId: nodeB, createdByAccountId: ADMIN });
    await store.register({ tenantId: TENANT_B, nodeId: nodeC, createdByAccountId: ADMIN });
    await store.revoke({ tenantId: TENANT_B, nodeId: nodeC });

    // Only ACTIVE rows of the given tenants; empty membership sees nothing.
    expect((await store.listActive([TENANT_A, TENANT_B])).map((row) => row.nodeId)).toEqual([
      nodeA,
      nodeB
    ]);
    expect(await store.listActive([TENANT_A])).toHaveLength(1);
    expect(await store.listActive([])).toEqual([]);
  });
});
