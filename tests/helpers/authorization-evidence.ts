import { newEntityId } from '@keeco/ids';
import type { AuthorizationEvidence, AuthorizationRequest, Decision } from '@keeco/contracts';
import { authorizationRequestDigest, authorizationSnapshotDigest } from '@keeco/identity';

export function evidenceFixture() {
  const scope = { tenantId: newEntityId(), userId: newEntityId() };
  const request: AuthorizationRequest = {
    principal: {
      kind: 'account',
      accountId: scope.userId,
      scope,
      proof: { kind: 'session', sessionId: newEntityId() }
    },
    action: 'agent.license.grant',
    resource: { type: 'agent.publication', id: newEntityId(), scope },
    context: { argumentsDigest: authorizationSnapshotDigest({ audience: 'owner' }) }
  };
  const snapshot = {
    subjectId: scope.userId,
    action: request.action,
    resourceId: request.resource.id,
    revision: '1'
  };
  const basis: AuthorizationEvidence['basis'][number] = {
    authority: 'account',
    domain: 'agent',
    scope,
    id: newEntityId(),
    revision: '1',
    contentDigest: authorizationSnapshotDigest(snapshot)
  };
  const evidenceFor = (input = request): AuthorizationEvidence => ({
    schemaVersion: 1,
    basis: [basis],
    confirmedScopeDigest: authorizationRequestDigest(input),
    policyVersion: 'publication/1'
  });
  const allow = (input = request): Decision => ({
    effect: 'allow',
    decisionId: newEntityId(),
    policyVersion: 'publication/1',
    expiresAt: null,
    obligations: [{ kind: 'audit' }],
    evidence: evidenceFor(input)
  });
  return { scope, request, snapshot, basis, evidenceFor, allow };
}
