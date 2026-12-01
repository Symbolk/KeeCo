import { createHash } from 'node:crypto';
import {
  authorizationEvidenceSchema,
  type AuthorizationBasisRef,
  type AuthorizationEvidence,
  type AuthorizationRequest,
  type Principal
} from '@keeco/contracts';

/** Structural validation only: a valid reference is not proof of authority. */
export function validateAuthorizationEvidence(value: unknown): AuthorizationEvidence {
  return authorizationEvidenceSchema.parse(value);
}

function canonical(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  throw new Error('authorization_snapshot_not_json');
}

/** Callers must supply the owning domain's explicit non-secret snapshot projection. */
export function authorizationSnapshotDigest(snapshot: unknown): string {
  return `sha256:${createHash('sha256').update(canonical(snapshot)).digest('hex')}`;
}

export function verifyAuthorizationBasisSnapshot(
  basis: AuthorizationBasisRef,
  snapshot: unknown
): void {
  if (basis.contentDigest !== authorizationSnapshotDigest(snapshot))
    throw new Error('authorization_basis_digest_mismatch');
}

function subject(principal: Principal): unknown {
  switch (principal.kind) {
    case 'account':
      return { kind: principal.kind, id: principal.accountId, scope: principal.scope };
    case 'local-owner':
      return {
        kind: principal.kind,
        id: principal.ownerId,
        deviceId: principal.deviceId,
        scope: principal.scope
      };
    case 'service':
      return { kind: principal.kind, id: principal.serviceAccountId, scope: principal.scope };
    case 'device':
      return { kind: principal.kind, id: principal.deviceId, represented: principal.onBehalfOf };
    case 'agent-run':
      return {
        kind: principal.kind,
        id: principal.runId,
        delegationId: principal.delegationId,
        initiator: subject(principal.initiator),
        scope: principal.scope
      };
  }
}

/** Bind evidence to this command, not authentication secrets or arbitrary caller fields. */
export function authorizationRequestDigest(request: AuthorizationRequest): string {
  return authorizationSnapshotDigest({
    principal: subject(request.principal),
    action: request.action,
    resource: {
      type: request.resource.type,
      id: request.resource.id,
      scope: request.resource.scope
    },
    context: {
      sessionId: request.context?.sessionId ?? null,
      projectId: request.context?.projectId ?? null,
      dataClasses: [...(request.context?.dataClasses ?? [])].sort(),
      operation: request.context?.operation ?? null,
      backgroundScan: request.context?.backgroundScan === true,
      capabilityId: request.context?.capabilityId ?? null,
      operationVersion: request.context?.operationVersion ?? null,
      callId: request.context?.callId ?? null,
      attemptId: request.context?.attemptId ?? null,
      generation: request.context?.generation ?? null,
      nativeTool: request.context?.nativeTool ?? null,
      argumentsDigest: request.context?.argumentsDigest ?? null,
      ...(request.context?.licenseIssuance
        ? { licenseIssuance: request.context.licenseIssuance }
        : {}),
      ...(request.context?.licenseUse ? { licenseUse: request.context.licenseUse } : {}),
      ...(request.context?.licenseReplacement
        ? { licenseReplacement: request.context.licenseReplacement }
        : {})
    }
  });
}

/** Combine independent decisions only after each input has been validated against its own request. */
export function combineAuthorizationEvidence(
  request: AuthorizationRequest,
  policyVersion: string,
  inputs: readonly AuthorizationEvidence[]
): AuthorizationEvidence {
  const basis = new Map<string, AuthorizationBasisRef>();
  for (const evidence of inputs) {
    for (const ref of evidence.basis) basis.set(canonical(ref), ref);
  }
  return validateAuthorizationEvidence({
    schemaVersion: 1,
    basis: [...basis.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, ref]) => ref),
    confirmedScopeDigest: authorizationRequestDigest(request),
    policyVersion
  });
}
