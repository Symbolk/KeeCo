import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  identityGovernanceReceipt,
  identityGovernanceSnapshot,
  verifyIdentityGovernanceEvidence,
  InMemoryIdentityAuditLog,
  MemoryIdentityTransactor,
  type IdentityAuditEntry
} from '@keeco/identity';

function entry(): IdentityAuditEntry {
  return {
    tenantId: newEntityId(),
    actorUserId: newEntityId(),
    action: 'identity.roles.replace',
    resourceType: 'user',
    resourceId: newEntityId(),
    at: '2026-10-31T00:00:00.000Z',
    ipAddress: '127.0.0.1',
    userAgent: 'transport-sentinel',
    payload: {
      roles: ['model_admin'],
      resolvedRoles: [{ id: newEntityId(), code: 'model_admin', scope: 'tenant' }],
      governance: {
        schemaVersion: 1,
        policyVersion: 'identity-role-governance-v1',
        actorRoles: ['tenant_admin'],
        requiredPermission: null
      }
    }
  };
}

describe('original identity governance history evidence', () => {
  it('exports only the safe snapshot and verifies the exact revision and owner scope', () => {
    const original = entry();
    const receipt = identityGovernanceReceipt(newEntityId(), original);
    if (receipt.status !== 'recorded') throw new Error('Missing receipt');
    expect(verifyIdentityGovernanceEvidence(receipt.basis, original)).toEqual(
      identityGovernanceSnapshot(original)
    );
    expect(JSON.stringify(identityGovernanceSnapshot(original))).not.toContain(
      'transport-sentinel'
    );
    expect(
      verifyIdentityGovernanceEvidence({ ...receipt.basis, revision: '2' }, original)
    ).toBeNull();
    expect(
      verifyIdentityGovernanceEvidence({ ...receipt.basis, authority: 'device' }, original)
    ).toBeNull();
    expect(
      verifyIdentityGovernanceEvidence(receipt.basis, { ...original, actorUserId: newEntityId() })
    ).toBeNull();
  });
  it('leaves old, incomplete and inconsistent audit records unproven', () => {
    const original = entry();
    expect(identityGovernanceReceipt('42', original)).toEqual({ status: 'legacy-incomplete' });
    expect(
      identityGovernanceReceipt(newEntityId(), { ...original, payload: { roles: ['model_admin'] } })
    ).toEqual({ status: 'legacy-incomplete' });
    expect(
      identityGovernanceReceipt(newEntityId(), {
        ...original,
        payload: { ...original.payload, roles: ['tenant_admin'] }
      })
    ).toEqual({ status: 'legacy-incomplete' });
    expect(identityGovernanceSnapshot({ ...original, payload: null as never })).toBeNull();
  });
  it('keeps staged receipts unreadable until commit and detaches caller objects', async () => {
    const audit = new InMemoryIdentityAuditLog();
    const tx = new MemoryIdentityTransactor();
    const original = entry();
    const receipt = await tx.within(async (handle) => {
      const pending = audit.record(original, handle);
      (original.payload.roles as string[])[0] = 'tenant_admin';
      const value = await pending;
      if (value.status !== 'recorded') throw new Error('Missing receipt');
      expect(audit.readGovernanceEvidence(value.basis)).toBeNull();
      return value;
    });
    expect(audit.readGovernanceEvidence(receipt.basis)).toMatchObject({
      command: { roles: ['model_admin'] }
    });
    const snapshot = audit.readGovernanceEvidence(receipt.basis)!;
    snapshot.actorUserId = newEntityId();
    expect(audit.readGovernanceEvidence(receipt.basis)?.actorUserId).not.toBe(snapshot.actorUserId);
  });
  it('never exposes a receipt for a rolled-back audit transaction', async () => {
    const audit = new InMemoryIdentityAuditLog();
    const tx = new MemoryIdentityTransactor();
    const original = entry();
    let ref: ReturnType<typeof identityGovernanceReceipt> | undefined;
    await expect(
      tx.within(async (handle) => {
        ref = await audit.record(original, handle);
        throw new Error('commit failed');
      })
    ).rejects.toThrow('commit failed');
    expect(ref?.status).toBe('recorded');
    if (ref?.status === 'recorded') expect(audit.readGovernanceEvidence(ref.basis)).toBeNull();
    expect(audit.entries).toHaveLength(0);
  });
});
