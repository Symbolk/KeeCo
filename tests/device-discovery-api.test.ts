import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { DeviceDiscoveryError } from '@keeco/connections';
import { newEntityId } from '@keeco/ids';
import { registerDeviceDiscoveryRoutes } from '../apps/api/src/device-discovery.js';

describe('local device discovery API', () => {
  it('requires a local actor and matching origin before enumerating or scanning', async () => {
    const app = Fastify();
    let actor: { ownerId: string } | null = null;
    const discovery = { addresses: vi.fn(() => []), scan: vi.fn() };
    registerDeviceDiscoveryRoutes(app, { actor: () => actor, discovery: () => discovery });
    try {
      const url = '/api/v1/connectors/devices/discovery/interfaces';
      expect(
        (await app.inject({ method: 'POST', url, headers: { origin: 'http://localhost:80' } }))
          .statusCode
      ).toBe(401);
      actor = { ownerId: newEntityId() };
      expect(
        (await app.inject({ method: 'POST', url, headers: { origin: 'https://other.invalid' } }))
          .statusCode
      ).toBe(403);
      expect((await app.inject({ method: 'POST', url })).statusCode).toBe(403);
      expect(discovery.addresses).not.toHaveBeenCalled();
      const result = await app.inject({
        method: 'POST',
        url,
        headers: { origin: 'http://localhost:80' }
      });
      expect(result.statusCode).toBe(200);
      expect(result.headers['cache-control']).toBe('no-store');
    } finally {
      await app.close();
    }
  });
  it('rejects caller authority fields and exposes sanitized busy/unavailable errors', async () => {
    const app = Fastify();
    let available = true;
    const discovery = {
      addresses: () => [],
      scan: vi.fn(async () => {
        throw new DeviceDiscoveryError('discovery_busy');
      })
    };
    const accountId = newEntityId();
    registerDeviceDiscoveryRoutes(app, {
      actor: () => ({ ownerId: accountId }),
      discovery: () => (available ? discovery : undefined)
    });
    try {
      const base = {
        method: 'POST' as const,
        url: '/api/v1/connectors/devices/discovery/scan',
        headers: { origin: 'http://localhost:80' }
      };
      const input = { interfaceName: 'test-interface', address: '192.0.2.10' };
      expect(
        (await app.inject({ ...base, payload: { ...input, accountId: 'forged' } })).statusCode
      ).toBe(400);
      expect(discovery.scan).not.toHaveBeenCalled();
      expect((await app.inject({ ...base, payload: input })).statusCode).toBe(409);
      available = false;
      expect((await app.inject({ ...base, payload: input })).json()).toEqual({
        error: { code: 'discovery_unavailable' }
      });
    } finally {
      await app.close();
    }
  });
});
