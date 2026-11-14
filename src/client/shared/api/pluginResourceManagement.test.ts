import { afterEach, expect, it, vi } from 'vitest';
import {
  pluginResourceManagementApi as api,
  type ExternalPublicationInput
} from './pluginResourceManagement';
import { setActiveTenantScope } from './tenantScope';
import { setManagementCredentialActive } from './credentialAudience';
afterEach(() => {
  setActiveTenantScope(null);
  setManagementCredentialActive(false);
  vi.unstubAllGlobals();
});
it('paginates publication history with the original cursor and explicit owner audience', async () => {
  const fetcher = vi.fn().mockImplementation(async () => new Response('[]', { status: 200 }));
  vi.stubGlobal('fetch', fetcher);
  setActiveTenantScope('unrelated');
  const signal = new AbortController().signal;
  const after = '019f0000-0000-7000-8000-000000000099';
  await api.publications(signal, 'enterprise-a', { after });
  await api.publications(signal);
  const enterprise = new URL(fetcher.mock.calls[0][0], 'http://localhost');
  expect(Object.fromEntries(enterprise.searchParams)).toEqual({
    enterpriseId: 'enterprise-a',
    after,
    limit: '100'
  });
  expect(fetcher.mock.calls[0][1].headers['X-KeeCo-Credential-Audience']).toBe('management');
  expect(fetcher.mock.calls[1][0]).toBe('/api/v1/plugin-resources/external-publications?limit=100');
  expect(fetcher.mock.calls[1][1].headers['X-KeeCo-Credential-Audience']).toBe('use');
});
it('binds every enterprise read and command to its explicit target and management audience', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
  fetcher.mockImplementation(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetcher);
  setActiveTenantScope('unrelated');
  const signal = new AbortController().signal;
  const target = 'enterprise-a';
  await api.items(signal, target);
  await api.detail('item', signal, target);
  await api.publish('item', 'version', 3, target);
  await api.withdraw('item', 3, target);
  await api.revoke('item', 'version', 3, target);
  await api.publications(signal, target);
  await api.publication('job', signal, target);
  await api.controlPublication('job', 'cancel', target);
  await api.submitPublication(
    { visibility: 'owner', files: [], components: [] } as unknown as ExternalPublicationInput,
    target
  );
  expect(fetcher).toHaveBeenCalledTimes(9);
  for (const [url, init] of fetcher.mock.calls) {
    const query = new URL(url, 'http://localhost').searchParams;
    expect(query.get('enterpriseId')).toBe(target);
    expect(query.has('tenantId')).toBe(false);
    expect(init.headers['X-KeeCo-Credential-Audience']).toBe('management');
  }
});
it('keeps personal management and credential discovery on use audience without inherited tenant or activation', async () => {
  const fetcher = vi
    .fn()
    .mockImplementation(
      async () => new Response(JSON.stringify({ scopes: [], active: null }), { status: 200 })
    );
  vi.stubGlobal('fetch', fetcher);
  setManagementCredentialActive(true);
  setActiveTenantScope('other');
  await api.items();
  await api.targets();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/plugin-resources/management/items',
    '/api/v1/auth/management-session'
  ]);
  for (const [, init] of fetcher.mock.calls)
    expect(init.headers['X-KeeCo-Credential-Audience']).toBe('use');
});
it('requests only the independent management credential and validates its response', async () => {
  const fetcher = vi.fn().mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          active: { tenantId: 'enterprise-a', userId: 'member', name: '企业甲', roles: [] }
        }),
        { status: 200 }
      )
  );
  vi.stubGlobal('fetch', fetcher);
  await api.activateTarget('enterprise-a');
  expect(fetcher.mock.calls[0][0]).toBe('/api/v1/auth/management-session');
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ tenantId: 'enterprise-a' });
  expect(fetcher.mock.calls[0][1].headers['X-KeeCo-Credential-Audience']).toBe('use');
  fetcher.mockImplementation(async () => new Response('{}', { status: 200 }));
  await expect(api.activateTarget('enterprise-a')).rejects.toThrow();
});
