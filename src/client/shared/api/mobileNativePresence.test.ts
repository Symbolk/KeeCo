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

const ownerView = {
  kind: 'local-owner',
  ownerId: '0192abba-0000-7000-8000-000000000001',
  deviceId: '0192abba-0000-7000-8000-000000000004',
  deviceName: 'Isolated phone',
  accountLinks: [],
  scope: {
    userId: '0192abba-0000-7000-8000-000000000002',
    tenantId: '0192abba-0000-7000-8000-000000000003',
    status: 'active'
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
      call.operation === 'owner.current' ? resultEnvelope(key, ownerView) : describeResult(key)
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
      expect(body['kind']).toBe('local-owner');
      expect(body['ownerId']).toBe(ownerView.ownerId);
      expect(body['scope']).toEqual({
        userId: ownerView.scope.userId,
        tenantId: ownerView.scope.tenantId
      });
      expect(body).not.toHaveProperty('accountId');
      expect(body).not.toHaveProperty('roles');
      expect(body['productSurface']).toBe('application');
    }
  });

  it('exposes the prepared calendar and notifications on the current native protocol', async () => {
    installCarrier((call, key) =>
      call.operation === 'owner.current'
        ? resultEnvelope(key, ownerView)
        : {
            kind: 'result',
            protocol: { major: 1, minor: 20 },
            key,
            result: {
              protocol: { major: 1, minor: 20 },
              capabilities: READY_CAPABILITIES,
              platformLabel: 'android'
            }
          }
    );
    const response = await handleMobileNativeApiRequest('GET', '/api/v1/me');
    const body = await response!.json();
    expect(body.unavailableFeatures).not.toContain('notifications');
    expect(body.unavailableFeatures).not.toContain('meetingAgenda');
  });

  it('adds nothing on the web lane: without a carrier /me stays with the server', async () => {
    expect(hasMobileNativeCarrier()).toBe(false);
    expect(await handleMobileNativeApiRequest('GET', '/api/v1/me')).toBeNull();
    expect(await handleMobileNativeApiRequest('GET', '/api/center/v1/me')).toBeNull();
  });

  it('never carries the marker on the honest 401 of a dead session', async () => {
    installCarrier((call, key) =>
      call.operation === 'owner.current' ? resultEnvelope(key, null) : describeResult(key)
    );
    const response = await handleMobileNativeApiRequest('GET', '/api/v1/me');
    expect(response?.status).toBe(401);
    const body = (await response?.json()) as Record<string, unknown>;
    expect(body['unavailableFeatures']).toBeUndefined();
  });
});
