// Host identity and lifetime protocol only; no model invocation or response.
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { ExecutionPrincipal } from '@keeco/agent-runtime';
import type { SessionMaintenanceSourceRequest } from '@keeco/execution-plane';
import { createLocalSessionMaintenanceSourceValidator } from '../apps/api/src/local-session-compaction.js';

function fixture() {
  const owner = { ownerId: newEntityId(), userId: newEntityId(), tenantId: newEntityId() },
    deviceId = newEntityId(),
    workspaceId = newEntityId();
  const request: SessionMaintenanceSourceRequest = {
    purpose: 'session-compaction',
    sessionId: newEntityId(),
    audience: 'owner',
    snapshotDigest: 'original',
    sections: [],
    principal: {
      subject: { kind: 'user', id: owner.userId },
      tenantId: owner.tenantId,
      workspaceId,
      source: 'http-session',
      delegatedBy: null
    }
  };
  let tick = 0;
  const proof = () => ({
    kind: 'local-owner' as const,
    ownerId: owner.ownerId,
    deviceId,
    proof: {
      kind: 'loopback' as const,
      channel: 'trusted-host' as const,
      verifiedAt: new Date(++tick).toISOString()
    }
  });
  const reader = {
    validateMaintenance: vi.fn(async (_request: SessionMaintenanceSourceRequest) => {})
  };
  const options = {
    workspaceId,
    owner: vi.fn(async () => owner),
    principal: vi.fn(async (): Promise<ExecutionPrincipal> => ({
      ...request.principal,
      source: 'trusted-local',
      localOwnerAuthentication: proof()
    })),
    reader: () => reader
  };
  return {
    owner,
    request,
    proof,
    reader,
    options,
    validate: createLocalSessionMaintenanceSourceValidator(options)
  };
}
it('supplies a fresh proof without mutating the HTTP principal and accepts its later revalidation', async () => {
  const f = fixture(),
    original = structuredClone(f.request);
  await f.validate(f.request);
  expect(f.request).toEqual(original);
  expect(f.reader.validateMaintenance).toHaveBeenCalledTimes(1);
  const received = f.reader.validateMaintenance.mock.calls[0]![0];
  expect(received.principal.localOwnerAuthentication?.ownerId).toBe(f.owner.ownerId);
  expect(received.principal.source).toBe('http-session');
  expect(f.options.principal).toHaveBeenCalledTimes(2);
});
it.each(['owner', 'device', 'channel', 'timestamp'] as const)(
  'refuses an existing mismatched %s proof before the reader',
  async (change) => {
    const f = fixture(),
      proof = f.proof();
    if (change === 'owner') proof.ownerId = newEntityId();
    if (change === 'device') proof.deviceId = newEntityId();
    const supplied =
      change === 'channel'
        ? { ...proof, proof: { ...proof.proof, channel: 'loopback' as const } }
        : proof;
    if (change === 'timestamp') supplied.proof.verifiedAt = 'invalid';
    f.request.principal = { ...f.request.principal, localOwnerAuthentication: supplied };
    await expect(f.validate(f.request)).rejects.toThrow('session_maintenance_access_denied');
    expect(f.reader.validateMaintenance).not.toHaveBeenCalled();
  }
);
it('refuses malformed trusted evidence before the reader', async () => {
  const f = fixture(),
    proof = f.proof();
  proof.proof.verifiedAt = 'invalid';
  f.options.principal.mockResolvedValue({
    ...f.request.principal,
    localOwnerAuthentication: proof
  });
  await expect(f.validate(f.request)).rejects.toThrow('session_maintenance_access_denied');
  expect(f.reader.validateMaintenance).not.toHaveBeenCalled();
});
it('refuses caller mutation during awaited host authentication before reading', async () => {
  const f = fixture();
  f.options.owner.mockImplementation(async () => {
    f.request.sections = [{ role: 'notice', inputId: null, text: 'changed' }];
    return f.owner;
  });
  await expect(f.validate(f.request)).rejects.toThrow('session_maintenance_context_changed');
  expect(f.reader.validateMaintenance).not.toHaveBeenCalled();
});
it.each(['owner', 'device', 'reader', 'abort'] as const)(
  'refuses %s changes before final disclosure',
  async (change) => {
    const f = fixture(),
      controller = new AbortController();
    f.reader.validateMaintenance.mockImplementation(async () => {
      if (change === 'owner')
        f.options.owner.mockResolvedValue({ ...f.owner, ownerId: newEntityId() });
      if (change === 'device') {
        const proof = f.proof();
        proof.deviceId = newEntityId();
        f.options.principal.mockResolvedValue({
          ...f.request.principal,
          localOwnerAuthentication: proof
        });
      }
      if (change === 'reader') f.options.reader = () => ({ ...f.reader });
      if (change === 'abort') controller.abort(new Error('stopped'));
    });
    await expect(f.validate(f.request, controller.signal)).rejects.toThrow();
  }
);
