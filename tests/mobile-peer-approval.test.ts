import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { PeerSessionRequest } from '@keeco/connections/portable';
import { forwardTrustedPeerApproval } from '../apps/mobile/host/trusted-peer-approval.js';

// Authorization/ABI projection only. No model or native system UI is replaced.
function setup() {
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  const sessionId = newEntityId(),
    runId = newEntityId();
  const request: PeerSessionRequest = {
    version: 1,
    pairingId: newEntityId(),
    grantId: newEntityId(),
    targetDeviceId: newEntityId(),
    sessionId,
    method: 'POST',
    path: `/api/v1/genui/runs/${runId}/permissions/call_mobile_1`,
    query: {},
    body: { requestDigest: 'a'.repeat(64), decision: 'approved' }
  };
  const run = {
    tenantId: actor.tenantId,
    sessionId,
    input: { principal: { subject: { kind: 'user', id: actor.userId } } }
  };
  return { actor, request, run, runId };
}

it('forwards the exact peer approval to the existing mobile control owner', async () => {
  const { actor, request, run, runId } = setup();
  const getRun = vi.fn(async () => run);
  const decide = vi.fn(async () => ({ outcome: 'approved' }));
  expect(await forwardTrustedPeerApproval(request, actor, getRun, decide)).toEqual({
    status: 200,
    body: { outcome: 'approved' }
  });
  expect(getRun).toHaveBeenCalledWith(runId);
  expect(decide).toHaveBeenCalledExactlyOnceWith({
    runId,
    callId: 'call_mobile_1',
    requestDigest: 'a'.repeat(64),
    decision: 'approved'
  });
});

it('refuses another session, tenant, owner or non-user principal before invoking controls', async () => {
  const { actor, request, run } = setup();
  const decide = vi.fn(async () => ({}));
  for (const candidate of [
    null,
    { ...run, tenantId: newEntityId() },
    { ...run, sessionId: newEntityId() },
    { ...run, input: { principal: { subject: { kind: 'user', id: newEntityId() } } } },
    { ...run, input: { principal: { subject: { kind: 'agent', id: actor.userId } } } }
  ]) {
    await expect(
      forwardTrustedPeerApproval(request, actor, async () => candidate, decide)
    ).rejects.toMatchObject({ statusCode: 403 });
  }
  expect(decide).not.toHaveBeenCalled();
});

it('preserves stale-digest refusals and fails closed without the control owner', async () => {
  const { actor, request, run } = setup();
  expect(
    await forwardTrustedPeerApproval(
      request,
      actor,
      async () => run,
      async () => ({
        ok: false,
        status: 409,
        code: 'APPROVAL_REFUSED',
        message: '授权请求已失效。'
      })
    )
  ).toEqual({
    status: 409,
    body: { error: { code: 'APPROVAL_REFUSED', message: '授权请求已失效。' } }
  });
  await expect(
    forwardTrustedPeerApproval(request, actor, async () => run, undefined)
  ).rejects.toMatchObject({ statusCode: 501 });
});

it('rejects persistent permission, path traversal and a mismatched operation', async () => {
  const { actor, request, run } = setup();
  const decide = vi.fn(async () => ({}));
  for (const input of [
    { ...request, body: { ...(request.body as object), remember: true } },
    { ...request, path: request.path + '/another-call' },
    { ...request, method: 'GET' as const, path: `/api/v1/sessions/${request.sessionId}` }
  ])
    await expect(
      forwardTrustedPeerApproval(input, actor, async () => run, decide)
    ).rejects.toThrow();
  expect(decide).not.toHaveBeenCalled();
});
