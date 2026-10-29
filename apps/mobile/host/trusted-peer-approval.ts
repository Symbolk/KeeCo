import { PeerTrustError } from '@keeco/identity/portable';
import { peerSessionOperation, type PeerSessionRequest } from '@keeco/connections/portable';
import type { TrustedEntryHandler } from './trusted-engine-core.js';

type RunOwner = {
  tenantId: string;
  sessionId?: string | null;
  input: { principal?: { subject: { kind: string; id: string } } | null };
};

/** PeerSessions checks the explicit grant; the existing control owner checks
 * the current run, digest, generation, expiration and execution permission. */
export async function forwardTrustedPeerApproval(
  request: PeerSessionRequest,
  actor: { tenantId: string; userId: string },
  getRun: (id: string) => Promise<RunOwner | null>,
  decide: TrustedEntryHandler | undefined
): Promise<{ status: number; body: unknown }> {
  if (peerSessionOperation(request) !== 'approval.respond')
    throw new PeerTrustError('peer_resource_denied');
  const segments = request.path.split('/');
  const runId = segments[5]!;
  const callId = segments[7]!;
  const run = await getRun(runId);
  if (
    !run ||
    run.tenantId !== actor.tenantId ||
    run.sessionId !== request.sessionId ||
    run.input.principal?.subject.kind !== 'user' ||
    run.input.principal.subject.id !== actor.userId
  )
    throw new PeerTrustError('peer_resource_denied');
  if (!decide) throw new PeerTrustError('peer_operation_unavailable', 501);
  const result = (await decide({ ...(request.body as object), runId, callId })) as Record<
    string,
    unknown
  >;
  if (result.ok === false)
    return {
      status: Number(result.status) || 403,
      body: { error: { code: result.code, message: result.message } }
    };
  return { status: 200, body: result };
}
