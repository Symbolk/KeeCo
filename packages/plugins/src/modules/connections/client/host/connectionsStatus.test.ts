import { describe, expect, it } from 'vitest';
import { describeConnections, parseConnections } from './connectionsStatus';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'conn-1',
    direction: 'inbound' as const,
    peer: { kind: 'desktop' as const, label: '办公室 Mac' },
    status: 'active' as const,
    scopes: [] as string[],
    credentialGeneration: 2,
    establishedAt: '2026-10-17T09:00:00.000Z',
    lastSeenAt: '2026-10-17T10:00:00.000Z',
    expiresAt: null,
    ...overrides
  };
}

function managedRow(overrides: Record<string, unknown> = {}) {
  const device = row();
  return {
    kind: 'device',
    connectorId: 'devices',
    connectionId: '019a1234-1234-7123-8123-123456789abc',
    ownerAccountId: '019a1234-1234-7123-8123-123456789abd',
    visibility: 'personal',
    accountLabel: device.peer.label,
    grantedOperations: [],
    status: device.status,
    connectedAt: device.establishedAt,
    expiresAt: null,
    device: {
      direction: device.direction,
      peer: device.peer,
      credentialGeneration: 2,
      lastSeenAt: device.lastSeenAt
    },
    ...overrides
  };
}

describe('connection view parsing', () => {
  it('accepts the frozen route payload, including an empty list', () => {
    expect(parseConnections({ connections: [] })).toEqual([]);
    expect(parseConnections({ connections: [managedRow()] })).toHaveLength(1);
  });

  it('counts migrated accounts once and keeps device and native status visible together', () => {
    const native = {
      connectionId: 'native',
      providerId: 'github',
      providerTitle: 'GitHub',
      appId: null,
      authMethod: 'device-code',
      externalAccountId: null,
      status: 'reauth_required',
      expiresAt: null,
      grantedScopes: [],
      enabledOperations: ['tags'],
      credentialRevision: 1
    };
    const summaries = parseConnections({ connections: [native, managedRow(), native] });
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toMatchObject({
      status: 'expired',
      peer: { kind: 'service', label: 'GitHub' },
      lastSeenAt: null
    });
    expect(describeConnections(summaries).activeCount).toBe(1);
  });

  it('renders external services alongside devices without inventing device credential facts', () => {
    const { device: _device, ...service } = managedRow();
    const rows = parseConnections({
      connections: [
        managedRow(),
        {
          ...service,
          connectionId: '019a1234-1234-7123-8123-123456789abe',
          kind: 'service',
          connectorId: 'http-request',
          accountLabel: '资料服务',
          grantedOperations: ['get']
        }
      ]
    });
    expect(describeConnections(rows).rows[1]?.summary.label).toContain('外部服务');
    expect(describeConnections(rows).rows[1]?.summary.detail).not.toContain('凭据');
  });

  it('preserves authoritative legacy account references without weakening connection IDs', () => {
    const legacy = managedRow({ ownerAccountId: 'acct:usr_legacy' });
    expect(parseConnections({ connections: [legacy] })).toHaveLength(1);
    expect(() =>
      parseConnections({ connections: [{ ...legacy, connectionId: 'legacy' }] })
    ).toThrow('connections_view_invalid');
    expect(() =>
      parseConnections({ connections: [managedRow({ ownerAccountId: 'usr_legacy' })] })
    ).toThrow('connections_view_invalid');
  });

  it('rejects a drifted payload whole instead of rendering part of it', () => {
    expect(() => parseConnections({ connections: [managedRow({ status: 'online' })] })).toThrow(
      'connections_view_invalid'
    );
    expect(() => parseConnections({ connections: [managedRow(), { id: '' }] })).toThrow(
      'connections_view_invalid'
    );
    expect(() => parseConnections({ rows: [] })).toThrow('connections_view_invalid');
  });
});

describe('connection view display', () => {
  it('shows a local-only install as normal, not as a missing connection', () => {
    const display = describeConnections([]);
    expect(display.summary).toMatchObject({ label: '仅本机使用', tone: 'ready' });
    expect(display.failureBanner).toBeNull();
  });

  it('counts only active connections as usable', () => {
    const display = describeConnections([
      row({ id: 'a' }),
      row({ id: 'b', status: 'pending' }),
      row({ id: 'c', status: 'expired' })
    ]);
    expect(display.total).toBe(3);
    expect(display.activeCount).toBe(1);
    expect(display.summary.tone).toBe('warning');
    expect(display.failures).toEqual([
      { peerKind: 'desktop', peerLabel: '办公室 Mac', reason: 'auth-expired' }
    ]);
  });

  it('scopes a revoked source to itself and leaves other sources working (U03)', () => {
    const display = describeConnections([
      row({ id: 'a', peer: { kind: 'mobile', label: '手机' } }),
      row({ id: 'b', status: 'revoked', peer: { kind: 'device', label: '会议室屏' } })
    ]);
    expect(display.failureBanner?.label).toContain('受限设备「会议室屏」');
    expect(display.failureBanner?.detail).toContain('其他 1 个来源与本机数据不受影响');
    expect(display.failureBanner?.detail).not.toMatch(/登出|重新登录/u);
  });

  it('never presents an active connection without authorized purpose as fully usable', () => {
    const display = describeConnections([row()]);
    expect(display.summary).toMatchObject({ label: '1 个来源可用', tone: 'ready' });
    expect(display.rows[0]?.summary.tone).toBe('warning');
    expect(display.rows[0]?.summary.label).toMatch(/未授权用途/u);
  });

  it('treats degraded as that source being unstable, not the account being signed out', () => {
    const display = describeConnections([row({ id: 'a' }), row({ id: 'b', status: 'degraded' })]);
    expect(display.failures[0]?.reason).toBe('network');
    expect(display.failureBanner?.tone).toBe('pending');
    expect(display.failureBanner?.label).not.toMatch(/登出|未登录/u);
  });
});
