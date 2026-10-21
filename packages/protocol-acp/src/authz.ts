import type { ExecutionPrincipal } from '@keeco/agent-runtime';

/**
 * Inbound identity and authorization ports for the ACP adapter (P25c).
 * The adapter never authenticates by itself and never trusts identity fields
 * from protocol payloads (cwd, clientInfo, _meta, body): the transport
 * principal comes from THIS port, fail closed on any dependency failure.
 */

/** Transport principal as derived from the trusted connection handshake. */
export interface AcpTransportPrincipal {
  readonly kind: 'user' | 'service';
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
}

export type AcpOperation =
  | { readonly kind: 'initialize' }
  | { readonly kind: 'session-new' }
  | { readonly kind: 'session-prompt'; readonly sessionKey: string }
  | { readonly kind: 'session-cancel'; readonly sessionKey: string }
  | { readonly kind: 'session-load'; readonly sessionKey: string }
  | { readonly kind: 'session-resume'; readonly sessionKey: string }
  | { readonly kind: 'session-close'; readonly sessionKey: string }
  | { readonly kind: 'outbound-connect'; readonly peerId: string }
  | { readonly kind: 'outbound-session'; readonly peerId: string }
  | { readonly kind: 'outbound-config-read'; readonly peerId: string }
  | { readonly kind: 'outbound-config-write'; readonly peerId: string }
  | { readonly kind: 'outbound-prompt'; readonly peerId: string }
  | { readonly kind: 'outbound-cancel'; readonly peerId: string };

export type AcpAuthorizationDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: string; readonly message: string };

export interface AcpAuthorizationPort {
  /**
   * Derives the transport principal for a connection from host-provided
   * metadata (stdio launch facts supplied by the bootstrap, in-process
   * caller identity — NEVER from the protocol stream). Returns null for an
   * unauthenticated caller; a dependency failure must throw (fail closed).
   */
  authenticate(input: {
    readonly transport: string;
    readonly metadata: Readonly<Record<string, string>>;
  }): Promise<AcpTransportPrincipal | null>;

  /**
   * Per-operation revalidation. Called on EVERY new/load/prompt/cancel/
   * resume/close and on related reads — never once per session.
   */
  authorize(
    principal: AcpTransportPrincipal,
    operation: AcpOperation
  ): Promise<AcpAuthorizationDecision>;

  /**
   * Transport-principal → local-execution-principal mapping (E01 contract).
   * Pure derivation; protocol payloads never widen what this returns.
   */
  executionPrincipalOf(principal: AcpTransportPrincipal): ExecutionPrincipal;
}

/**
 * Transport → execution principal mapping. `source` is AUDIT PROVENANCE of
 * the authenticating transport. An ACP Agent-role connection is host-admitted
 * over stdio — `'acp-stdio'` records that channel without claiming a session
 * cookie or a durable machine credential. `'acp-host-grant'` remains the
 * machine channel for service subjects whose grant is sealed with
 * BoundMachineAuthorization (cross-process mint). `delegatedBy: null` —
 * the transport principal IS the acting subject.
 */
export function executionPrincipalFromTransport(
  principal: AcpTransportPrincipal
): ExecutionPrincipal {
  return {
    tenantId: principal.tenantId,
    workspaceId: principal.workspaceId,
    subject: { kind: principal.kind, id: principal.id },
    source: 'acp-stdio',
    delegatedBy: null
  };
}

/** Runtime shape guard for principal values crossing trust boundaries. */
export function isAcpTransportPrincipal(value: unknown): value is AcpTransportPrincipal {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v['kind'] === 'user' || v['kind'] === 'service') &&
    typeof v['id'] === 'string' &&
    v['id'].length > 0 &&
    typeof v['tenantId'] === 'string' &&
    v['tenantId'].length > 0 &&
    typeof v['workspaceId'] === 'string' &&
    v['workspaceId'].length > 0
  );
}

/** Unambiguous textual encoding of a scope (used by keys and digests). */
export function acpScopeKey(scope: {
  tenantId: string;
  workspaceId: string;
  ownerSubjectKind: 'user' | 'service';
  ownerSubjectId: string;
}): string {
  return [scope.tenantId, scope.workspaceId, scope.ownerSubjectKind, scope.ownerSubjectId]
    .map((part) => `${String(part.length).padStart(4, '0')}:${part}`)
    .join('|');
}
