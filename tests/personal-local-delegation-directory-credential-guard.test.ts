import { describe, expect, it } from 'vitest';
import { createHostDelegationDirectory } from '../apps/api/src/local-entry.js';

/**
 * A01 composition guard (2026-10-18, from A04's defensive observation): a
 * cloud scope whose outbound registration row names ANOTHER tenant must never
 * carry that row's credential. The write path already refuses to persist such
 * a row (`outbound-enrollment` enforces targetTenantId === scope tenant), so
 * this only guards migrated/externally written rows — but the route must still
 * degrade to the configured origin WITH NO credential, never hand another
 * tenant's key to a `cloudOrigin` that could be a different deployment. The
 * target's own `delegation_scope_mismatch` judge remains the second line.
 *
 * Sources only, never executed during development; the unified isolated run
 * (A05) decides. Structural fake ports: the directory consumes only
 * `endpointOf` / `endpointFor` / `credentialFor`, so no store is opened here.
 */

const HOST_TENANT = 'tenant-host';
const SCOPE_TENANT = 'tenant-a';
const CONFIG_ORIGIN = 'https://cloud.example.com';
const OK_KEY = { kind: 'ok' as const, deviceKey: 'kdk-host-outbound-key' };

function directoryWith(
  enrollment: { baseUrl: string; tenantId: string } | null,
  credential: { kind: 'ok'; deviceKey: string } | { kind: 'unavailable'; reason: string } | null
) {
  return createHostDelegationDirectory({
    endpoints: { endpointOf: async () => null },
    resolveTenant: async () => HOST_TENANT,
    cloudOrigin: CONFIG_ORIGIN,
    enrollmentEndpoints: { endpointFor: async () => enrollment },
    credentials: { credentialFor: async () => credential }
  });
}

describe('composition: cloud credential attachment is tenant-matched only', () => {
  it('attaches the provider when the registration names the scope tenant, using the learned baseUrl', async () => {
    const route = await directoryWith(
      { baseUrl: 'https://peer.example.com', tenantId: SCOPE_TENANT },
      OK_KEY
    ).resolve(`cloud:${SCOPE_TENANT}`);
    expect(route).not.toBeNull();
    expect(route!.baseUrl).toBe('https://peer.example.com');
    expect(route!.tenantId).toBe(SCOPE_TENANT);
    expect(typeof route!.credential?.credential).toBe('function');
    await expect(route!.credential!.credential()).resolves.toEqual(OK_KEY);
  });

  it('falls to the configured origin and withholds the credential when the row names another tenant', async () => {
    const route = await directoryWith(
      { baseUrl: 'https://peer.example.com', tenantId: 'tenant-b' },
      OK_KEY
    ).resolve(`cloud:${SCOPE_TENANT}`);
    expect(route).not.toBeNull();
    // Routing never crosses tenants: the mismatched row's endpoint is ignored…
    expect(route!.baseUrl).toBe(CONFIG_ORIGIN);
    expect(route!.tenantId).toBe(SCOPE_TENANT);
    // …and its key never rides the config-routed request. The provider is
    // absent entirely, not merely answering 'unavailable'.
    expect(route && Object.hasOwn(route, 'credential')).toBe(false);
  });

  it('keeps the provider when no enrollment row exists so the refusal stays local and typed', async () => {
    const route = await directoryWith(null, {
      kind: 'unavailable',
      reason: 'vault locked'
    }).resolve(`cloud:${SCOPE_TENANT}`);
    expect(route).not.toBeNull();
    expect(route!.baseUrl).toBe(CONFIG_ORIGIN);
    expect(route && Object.hasOwn(route, 'credential')).toBe(true);
    // The source's own answer — a locked vault refuses locally, before any
    // bytes leave (never 'unreachable').
    await expect(route!.credential!.credential()).resolves.toEqual({
      kind: 'unavailable',
      reason: 'vault locked'
    });
  });
});
