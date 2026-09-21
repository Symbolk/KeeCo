import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './errors';
import {
  pluginMarketApi,
  pluginConfigurationsApi,
  pluginMarketFailure,
  type PluginSelectionRequest,
  type ExactOfferRef
} from './pluginMarket';
import { markSessionAbsent, markSessionPresent } from './session';
import { setActiveTenantScope } from './tenantScope';

const fetchMock = vi.fn();
const digest = 'sha256:' + 'a'.repeat(64);

describe('Plugin Market API', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
    setActiveTenantScope('tenant-a');
    fetchMock.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
  });

  afterEach(() => {
    fetchMock.mockReset();
    markSessionAbsent();
    setActiveTenantScope(null);
    vi.unstubAllGlobals();
  });

  it('sends a bundle as raw bytes with the current tenant and explicit admission', async () => {
    const file = new File(['zip bytes'], 'plugin.bundle.zip');
    await pluginMarketApi.importBundle(file, false, 'bundle-request');
    const [raw, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const url = new URL(raw, 'http://localhost');
    expect(url.pathname).toBe('/api/v1/plugin-market/bundle-imports');
    expect(url.searchParams.get('tenantId')).toBe('tenant-a');
    expect(url.searchParams.get('admit')).toBe('false');
    expect(init.body).toBe(file);
    expect(new Headers(init.headers).get('Content-Type')).toBe(
      'application/vnd.tlaic.plugin-bundle+zip'
    );
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('bundle-request');
  });

  it('lists with bounded filters and an opaque cursor inside the active tenant scope', async () => {
    await pluginMarketApi.listOffers({
      contract: 'harness.tool.v1',
      source: 'plugin',
      availability: 'available',
      pageSize: 50,
      cursor: 'signed.cursor'
    });

    const [raw, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const url = new URL(raw, 'http://localhost');
    expect(url.pathname).toBe('/api/v1/plugin-market/offers');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      tenantId: 'tenant-a',
      contract: 'harness.tool.v1',
      source: 'plugin',
      availability: 'available',
      pageSize: '50',
      cursor: 'signed.cursor'
    });
    expect(init.method).toBe('GET');
  });

  it('always reads offer details with a complete exact reference', async () => {
    const reference: ExactOfferRef = {
      offerId: 'offer-1',
      revisionId: 'revision-1',
      digest
    };
    await pluginMarketApi.getOffer(reference);

    const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      ...reference,
      tenantId: 'tenant-a'
    });
  });

  it('publishes tenant-free intent with an explicit replay identity', async () => {
    const request: PluginSelectionRequest = {
      subject: { kind: 'workflow', id: 'workflow-1' },
      policy: { policyId: 'policy-1', revisionId: 'revision-1', digest },
      slots: [{ slotId: 'tools', mode: 'disabled', offers: [] }],
      expectedSubjectVersion: 3
    };
    await pluginMarketApi.publishSelection(request, 'plugin-selection:request-1');

    const [raw, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new URL(raw, 'http://localhost').pathname).toBe('/api/v1/plugin-market/selections');
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('plugin-selection:request-1');
    expect(JSON.parse(String(init.body))).toEqual(request);
    expect(String(init.body)).not.toContain('tenantId');
  });

  it('installs and activates exact Plugin identities with separate replay keys', async () => {
    await pluginMarketApi.installPackage(
      { releaseHandle: 'release-search-1', scope: { kind: 'tenant' } },
      'plugin-install:request-1'
    );
    await pluginMarketApi.activatePackage(
      { installationHandle: 'installation-search-1', requestedLeaseSeconds: 3600 },
      'plugin-activate:request-1'
    );
    await pluginMarketApi.revokeActivation({
      leaseHandle: 'lease-search-1',
      expectedRecordDigest: digest,
      reason: 'operator_requested'
    });

    const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
    expect(new URL(calls[0][0], 'http://localhost').pathname).toBe(
      '/api/v1/plugin-market/installations'
    );
    expect(new Headers(calls[0][1].headers).get('Idempotency-Key')).toBe(
      'plugin-install:request-1'
    );
    expect(new URL(calls[1][0], 'http://localhost').pathname).toBe(
      '/api/v1/plugin-market/activations'
    );
    expect(new Headers(calls[1][1].headers).get('Idempotency-Key')).toBe(
      'plugin-activate:request-1'
    );
    expect(new URL(calls[2][0], 'http://localhost').pathname).toBe(
      '/api/v1/plugin-market/activations/revocations'
    );
    expect(new Headers(calls[2][1].headers).has('Idempotency-Key')).toBe(false);
  });

  it('uses the exact self configuration route and never sends an owner identity', async () => {
    await pluginConfigurationsApi.upsert(
      { scope: 'self', packageKey: 'tlaic.search', pluginKey: 'search' },
      {
        values: { api_key: 'write-only-canary' },
        expectedControlVersion: 0,
        idempotencyKey: 'self-config-request-1'
      }
    );

    const [raw, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const url = new URL(raw, 'http://localhost');
    expect(url.pathname).toBe('/api/self/v1/plugin/configurations');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      packageKey: 'tlaic.search',
      pluginKey: 'search'
    });
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('self-config-request-1');
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      values: { api_key: 'write-only-canary' },
      expectedControlVersion: 0
    });
    expect(body.ownerUserHandle).toBeUndefined();
  });

  it('uses the tenant Plugin Market configuration route with an exact installation', async () => {
    await pluginConfigurationsApi.get({
      scope: 'tenant',
      tenantId: 'tenant-a',
      installationHandle: 'installation-search-1',
      pluginKey: 'search'
    });

    const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(url.pathname).toBe('/api/v1/plugin-market/configurations');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      tenantId: 'tenant-a',
      installationHandle: 'installation-search-1',
      pluginKey: 'search'
    });
  });

  it('preserves an installed instance for self configuration instead of reducing it to a package', async () => {
    await pluginConfigurationsApi.get({
      scope: 'self',
      packageKey: 'acme.search',
      pluginKey: 'search',
      installationHandle: 'installation-personal-2'
    });
    const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(url.pathname).toBe('/api/self/v1/plugin/configurations');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      installationHandle: 'installation-personal-2',
      pluginKey: 'search',
      tenantId: 'tenant-a'
    });
  });

  it('maps version conflict and bounded server violations without parsing private details', () => {
    const conflict = pluginMarketFailure(
      new ApiError(409, 'state changed', { code: 'plugin_market_conflict' })
    );
    expect(conflict).toMatchObject({ kind: 'version_conflict', retryable: false });

    const rejected = pluginMarketFailure(
      new ApiError(422, 'selection rejected', {
        code: 'plugin_selection_rejected',
        violations: [
          {
            code: 'conflict',
            slotId: 'tools',
            ruleId: 'rule-1',
            offerRef: { offerId: 'offer-1', revisionId: 'revision-1', digest },
            message: 'Selected plugins conflict.',
            secret: 'must-not-be-copied'
          }
        ]
      })
    );
    expect(rejected).toEqual({
      kind: 'selection_rejected',
      message: 'selection rejected',
      retryable: false,
      violations: [
        {
          code: 'conflict',
          slotId: 'tools',
          ruleId: 'rule-1',
          offerRef: { offerId: 'offer-1', revisionId: 'revision-1', digest },
          message: 'Selected plugins conflict.'
        }
      ]
    });
  });

  it('replaces infrastructure failures with bounded user-facing messages', () => {
    const serverFailure = pluginMarketFailure(
      new ApiError(500, 'An internal error occurred. [internal_error]', {
        code: 'internal_error'
      })
    );
    expect(serverFailure).toEqual({
      kind: 'unknown',
      message: '插件服务处理异常，请稍后重试。',
      retryable: true,
      violations: []
    });
    expect(serverFailure.message).not.toContain('internal_error');

    expect(pluginMarketFailure(new ApiError(0, 'Failed to fetch'))).toMatchObject({
      kind: 'unavailable',
      message: '无法连接插件服务，请检查网络后重试。',
      retryable: true
    });
  });
});
