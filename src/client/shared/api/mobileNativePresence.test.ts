import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleMobileNativeApiRequest,
  hasMobileNativeCarrier,
  resetMobileNativeTransportForTest
} from './mobileNativeTransport';

/**
 * The /me half of the login-presence white-screen fix. The native trusted
 * host serves no webpage presence endpoint (the same reason the local server
 * lists `loginPresence` in LOCAL_UNAVAILABLE_FEATURES), so the native /me
 * projection must report it through `unavailableFeatures` — that is the
 * signal AuthProvider uses to keep useLoginDevicePresence off inside the
 * container. Identity facts stay the trusted view verbatim; the marker is
 * added ONLY on the native lane (web /me stays the server's own projection)
 * and never on the honest 401 a dead session produces.
 *
 * Fixtures follow the transport suite's conventions (real protocol v1.1
 * envelopes through a truthful READY carrier); this file is deliberately
 * independent so the presence projection can evolve with its own suite.
 */

interface CarrierCall {
  operation: string;
  payload: Record<string, unknown> | null;
}

/** A truthful READY capability report of the current Android build. */
const READY_CAPABILITIES: Record<string, boolean> = {
  verified_mobile_runtime: true,
  local_sqlite: true,
  os_secure_storage: true,
  local_execution: false,
  private_files: false,
  offline_pending_queue: false
};

function installCarrier(handler: (call: CarrierCall, key: string) => unknown): void {
  vi.stubGlobal('__keecoNativeBridge', {
    request: (envelope: {
      key: string;
      operation: string;
      payload: Record<string, unknown> | null;
    }) =>
      new Promise((resolve) => {
        resolve(
          handler({ operation: envelope.operation, payload: envelope.payload }, envelope.key)
        );
      })
  });
}

const describeResult = (
  key: string,
  capabilities: Record<string, boolean> = READY_CAPABILITIES
) => ({
  kind: 'result',
  protocol: { major: 1, minor: 4 },
  key,
  result: { protocol: { major: 1, minor: 4 }, capabilities, platformLabel: 'android' }
});

const accountView = {
  accountId: '0192abba-0000-7000-8000-000000000001',
  displayName: 'default',
  email: 'default.0192abba-0000-7000-8000-000000000001@accounts.invalid',
  ownerUser: {
    userId: '0192abba-0000-7000-8000-000000000002',
    tenantId: '0192abba-0000-7000-8000-000000000003',
    email: 'default.0192abba-0000-7000-8000-000000000001@accounts.invalid',
    displayName: 'default',
    status: 'active',
    roles: ['tenant_admin']
  }
};

const resultEnvelope = (key: string, result: unknown) => ({
  kind: 'result',
  protocol: { major: 1, minor: 4 },
  key,
  result
});

beforeEach(() => {
  resetMobileNativeTransportForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetMobileNativeTransportForTest();
});

describe('native /me login-presence projection', () => {
  it('reports loginPresence unavailable on both /me route aliases', async () => {
    installCarrier((call, key) =>
      call.operation === 'account.current' ? resultEnvelope(key, accountView) : describeResult(key)
    );
    for (const path of ['/api/v1/me', '/api/center/v1/me']) {
      const response = await handleMobileNativeApiRequest('GET', path);
      expect(response?.status).toBe(200);
      const body = (await response?.json()) as Record<string, unknown>;
      expect(body['unavailableFeatures']).toEqual(
        expect.arrayContaining([
          'loginPresence',
          'communityModelHub',
          'sessionRecommendations',
          'personalCompanion',
          'knowledge',
          'notifications',
          'matterHistory',
          'workflowCatalog'
        ])
      );
      // The identity projection itself is untouched — the owner-user row the
      // trusted engine reported, verbatim.
      expect(body['id']).toBe(accountView.ownerUser.userId);
      expect(body['tenantId']).toBe(accountView.ownerUser.tenantId);
      expect(body['roles']).toEqual(['tenant_admin']);
      expect(body['productSurface']).toBe('application');
    }
  });

  it('adds nothing on the web lane: without a carrier /me stays with the server', async () => {
    expect(hasMobileNativeCarrier()).toBe(false);
    expect(await handleMobileNativeApiRequest('GET', '/api/v1/me')).toBeNull();
    expect(await handleMobileNativeApiRequest('GET', '/api/center/v1/me')).toBeNull();
  });

  it('never carries the marker on the honest 401 of a dead session', async () => {
    installCarrier((call, key) =>
      call.operation === 'account.current' ? resultEnvelope(key, null) : describeResult(key)
    );
    const response = await handleMobileNativeApiRequest('GET', '/api/v1/me');
    expect(response?.status).toBe(401);
    const body = (await response?.json()) as Record<string, unknown>;
    expect(body['unavailableFeatures']).toBeUndefined();
  });
});
