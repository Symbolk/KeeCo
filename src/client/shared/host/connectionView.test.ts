import { describe, expect, it } from 'vitest';

import {
  connectionSummary,
  connectionViewFromWire,
  executionLocationLabel,
  identityClaimSummary,
  peerKindLabel,
  takeoverSummary,
  type ConnectionView
} from './connectionView';

const connection = (overrides: Partial<ConnectionView> = {}): ConnectionView => ({
  direction: 'outbound',
  peerKind: 'desktop',
  peerLabel: '办公室 Mac',
  status: 'active',
  scopes: ['session.read'],
  credentialGeneration: 1,
  lastSeenAt: '2026-10-17T10:00:00.000Z',
  expiresAt: null,
  ...overrides
});

describe('connection summary', () => {
  it('shows an active connection with its scope count and credential generation', () => {
    const summary = connectionSummary(connection());
    expect(summary).toMatchObject({ label: '已连接 · 桌面「办公室 Mac」', tone: 'ready' });
    expect(summary.detail).toMatch(/授权用途 1 项/u);
    expect(summary.detail).toMatch(/凭据第 1 代/u);
  });

  it('reports a fully retired credential ring as no valid credential, never generation 0', () => {
    const summary = connectionSummary(connection({ status: 'revoked', credentialGeneration: 0 }));
    expect(summary.detail).toMatch(/已无有效凭据/u);
    expect(summary.detail).not.toMatch(/第 0 代/u);
  });

  it('warns when a connection has no authorized purpose', () => {
    const summary = connectionSummary(connection({ scopes: [] }));
    expect(summary.tone).toBe('warning');
    expect(summary.label).toMatch(/未授权用途/u);
    expect(summary.detail).toMatch(/只能查看连接状态/u);
  });

  it('labels pending, degraded, revoked and expired states without optimism', () => {
    expect(connectionSummary(connection({ status: 'pending' }))).toMatchObject({ tone: 'pending' });
    expect(connectionSummary(connection({ status: 'degraded' }))).toMatchObject({
      tone: 'warning'
    });
    const revoked = connectionSummary(connection({ status: 'revoked' }));
    expect(revoked).toMatchObject({ tone: 'offline' });
    expect(revoked.detail).toMatch(/重新授权/u);
    expect(connectionSummary(connection({ status: 'expired' }))).toMatchObject({ tone: 'offline' });
  });

  it('includes the expiry when one exists', () => {
    const summary = connectionSummary(connection({ expiresAt: '2026-11-01T00:00:00.000Z' }));
    expect(summary.detail).toContain('到期 2026-11-01');
  });

  it('names peers without exposing ids or paths', () => {
    expect(peerKindLabel('device')).toBe('受限设备');
    expect(peerKindLabel('cloud')).toBe('云端');
  });
});

describe('identity claim summary', () => {
  it('presents the local default as normal, not as a missing login', () => {
    const summary = identityClaimSummary({
      kind: 'facts',
      state: 'unclaimed',
      claimable: true,
      blockers: []
    });
    expect(summary.label).toContain('本机使用');
    expect(summary.detail).toMatch(/无需注册或登录/u);
    expect(summary.tone).toBe('ready');
  });

  it('keeps upload and data claim as separate authorizations once claimed', () => {
    const summary = identityClaimSummary({
      kind: 'facts',
      state: 'claimed',
      claimable: true,
      blockers: []
    });
    expect(summary.label).toBe('已关联外部身份');
    expect(summary.detail).toMatch(/分别授权/u);
  });

  it('surfaces blockers instead of offering a claim that cannot work', () => {
    const summary = identityClaimSummary({
      kind: 'facts',
      state: 'unclaimed',
      claimable: false,
      blockers: ['未连接云端', '证书缺失']
    });
    expect(summary.detail).toContain('暂不可关联');
    expect(summary.detail).toContain('未连接云端');
    expect(summary.detail).toContain('证书缺失');
  });

  it('renders an unavailable view as unavailable, never as an unclaimed host', () => {
    const summary = identityClaimSummary({
      kind: 'unavailable',
      code: 'account_claim_state_unavailable'
    });
    expect(summary.label).toBe('身份关联状态暂不可用');
    expect(summary.tone).toBe('warning');
    expect(summary.detail).toContain('account_claim_state_unavailable');
    expect(summary.detail).toMatch(/本机使用不受影响/u);
    expect(summary.label).not.toMatch(/未关联/u);
  });
});

describe('takeover summary', () => {
  it('reports the current owner when nobody requests a takeover', () => {
    const summary = takeoverSummary({
      ownerEntry: 'desktop',
      candidates: [],
      reason: 'manual',
      since: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ label: '由桌面执行', tone: 'ready' });
  });

  it('treats a manual takeover as a pending request, not a grant', () => {
    const summary = takeoverSummary({
      ownerEntry: 'desktop',
      candidates: ['mobile'],
      reason: 'manual',
      since: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ tone: 'pending' });
    expect(summary.label).toContain('接管请求');
    expect(summary.detail).toMatch(/尚未生效/u);
  });

  it('treats a failover as unconfirmed until a receipt arrives', () => {
    const summary = takeoverSummary({
      ownerEntry: 'desktop',
      candidates: ['cloud'],
      reason: 'failover',
      since: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.label).toMatch(/可能已由云端接管/u);
    expect(summary.label).not.toMatch(/^已接管/u);
    expect(summary.detail).toMatch(/等待回执/u);
  });
});

describe('wire conversion', () => {
  it('copies the frozen connection DTO without inventing fields', () => {
    const view = connectionViewFromWire({
      id: 'conn-1',
      direction: 'inbound',
      peer: { kind: 'mobile', label: '手机' },
      status: 'degraded',
      scopes: ['session.read'],
      credentialGeneration: 3,
      establishedAt: '2026-10-17T09:00:00.000Z',
      lastSeenAt: '2026-10-17T10:00:00.000Z',
      expiresAt: null
    });
    expect(view).toEqual({
      direction: 'inbound',
      peerKind: 'mobile',
      peerLabel: '手机',
      status: 'degraded',
      scopes: ['session.read'],
      credentialGeneration: 3,
      lastSeenAt: '2026-10-17T10:00:00.000Z',
      expiresAt: null
    });
    expect(connectionSummary(view).tone).toBe('warning');
  });
});

describe('execution location', () => {
  it('marks stale location reports and never hides them', () => {
    const fresh = executionLocationLabel({
      entry: 'desktop',
      deviceLabel: '工作室 PC',
      reportedAt: '2026-10-17T10:00:00.000Z',
      stale: false
    });
    expect(fresh).toMatchObject({ tone: 'ready' });
    expect(fresh.label).toBe('在桌面（工作室 PC）执行');

    const stale = executionLocationLabel({
      entry: 'cloud',
      reportedAt: '2026-10-17T09:00:00.000Z',
      stale: true
    });
    expect(stale).toMatchObject({ tone: 'warning' });
    expect(stale.label).toContain('可能已过期');
  });
});
