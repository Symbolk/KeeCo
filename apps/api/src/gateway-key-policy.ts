import { GatewayAuthError } from '@keeco/model-gateway';

import { ipAllowed } from './ip-allowlist.js';

export function assertGatewayKeyAddress(
  scopes: Record<string, unknown>,
  peer: string | null
): void {
  const addresses = scopes.ipAllowlist;
  if (addresses === undefined) return;
  if (
    !Array.isArray(addresses) ||
    !addresses.every((ip) => typeof ip === 'string') ||
    !ipAllowed(addresses, peer)
  )
    throw new GatewayAuthError(
      'gateway_scope_denied',
      403,
      'Gateway API key source address denied.'
    );
}

const ENDPOINT_ALIASES: Record<string, string> = {
  'openai.chat': 'chat',
  'openai.responses': 'responses',
  'anthropic.messages': 'messages',
  'openai.embeddings': 'embeddings'
};

export function gatewayKeyScopeAllows(
  scopes: Record<string, unknown>,
  dimension: string,
  values: readonly string[]
): boolean {
  const allowed = scopes[dimension];
  if (allowed === undefined || allowed === null) return true;
  return (
    Array.isArray(allowed) &&
    allowed.every((value) => typeof value === 'string') &&
    (allowed.includes('*') || values.some((value) => allowed.includes(value)))
  );
}

export function assertGatewayKeyScope(
  scopes: Record<string, unknown>,
  protocol: string,
  model: string
): void {
  if (
    !gatewayKeyScopeAllows(scopes, 'models', [model]) ||
    !gatewayKeyScopeAllows(scopes, 'endpoints', [protocol, ENDPOINT_ALIASES[protocol] ?? protocol])
  ) {
    throw new GatewayAuthError(
      'gateway_scope_denied',
      403,
      'Gateway API key scope denied the request.'
    );
  }
}
