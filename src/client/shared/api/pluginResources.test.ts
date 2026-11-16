import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pluginResourcesApi } from './pluginResources';
import { apiGet } from './client';
import { setActiveTenantScope } from './tenantScope';

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  setActiveTenantScope('management-tenant');
  fetchMock.mockImplementation(() => Promise.resolve(new Response('[]', { status: 200 })));
});
afterEach(() => {
  setActiveTenantScope(null);
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe('app-store transport', () => {
  it('negotiates a complete skill group explicitly while preserving legacy detail requests', async () => {
    const signal = new AbortController().signal;
    await pluginResourcesApi.installation('item/id', signal);
    await pluginResourcesApi.installation('item/id', signal, { maxSkills: 8 });
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/plugin-resources/installations/item%2Fid');
    expect(fetchMock.mock.calls[1]![0]).toBe(
      '/api/v1/plugin-resources/installations/item%2Fid?maxSkills=8'
    );
    expect(fetchMock.mock.calls[1]![1].signal).toBeDefined();
    const selection = {
      skills: [1, 2].map((n) => ({
        skillId: `019f0000-0000-7000-8000-00000000000${n}`,
        revisionId: `019f0000-0000-7000-8000-00000000001${n}`,
        storeInstallationId: '019f0000-0000-7000-8000-000000000099'
      }))
    };
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(selection)));
    await expect(pluginResourcesApi.sessionSelection('item/id', { maxSkills: 8 })).resolves.toEqual(
      selection
    );
    expect(JSON.parse(fetchMock.mock.calls[2]![1].body)).toEqual({ maxSkills: 8 });
    for (const [path, options] of fetchMock.mock.calls) {
      expect(String(path)).not.toContain('tenantId');
      expect(new Headers(options.headers).has('x-tenant-id')).toBe(false);
    }
  });

  it('uses the explicitly selected installation host', async () => {
    await pluginResourcesApi.plan('item', 'version', { host: 'mobile' });
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      itemId: 'item',
      versionId: 'version',
      host: 'mobile',
      versionPolicy: 'fixed',
      configuration: []
    });
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/plugin-resources/plans');
  });
  it('validates and preserves the authoritative session selection without tenant scope', async () => {
    const selection = {
      skills: [
        {
          skillId: '019f0000-0000-7000-8000-000000000001',
          revisionId: '019f0000-0000-7000-8000-000000000002',
          storeInstallationId: '019f0000-0000-7000-8000-000000000003'
        }
      ]
    };
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(selection), { status: 200 }));
    await expect(pluginResourcesApi.sessionSelection('installation')).resolves.toEqual(selection);
    expect(fetchMock.mock.calls[0]![0]).toBe(
      '/api/v1/plugin-resources/installations/installation/session-selection'
    );
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: 'POST', body: '{}' });
  });
  it('rejects a session selection missing its installation reference', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          skills: [
            {
              skillId: '019f0000-0000-7000-8000-000000000001',
              revisionId: '019f0000-0000-7000-8000-000000000002'
            }
          ]
        }),
        { status: 200 }
      )
    );
    await expect(pluginResourcesApi.sessionSelection('installation')).rejects.toThrow();
  });
  it('applies the selected category before the server limit', async () => {
    await pluginResourcesApi.browse('', 'external-app');
    expect(fetchMock.mock.calls[0]![0]).toBe(
      '/api/v1/plugin-resources/items?category=external-app&limit=100'
    );
  });
  it('keeps every catalog and installation read on the authenticated principal without inherited tenant context', async () => {
    await pluginResourcesApi.browse('日程');
    await pluginResourcesApi.detail('item');
    await pluginResourcesApi.installations();
    await pluginResourcesApi.installation('installation');
    for (const [path, options] of fetchMock.mock.calls) {
      expect(String(path)).not.toContain('tenantId');
      expect(options.credentials).toBe('include');
      expect(options.method).toBe('GET');
      expect(options).not.toHaveProperty('inheritTenantScope');
    }
    expect(fetchMock.mock.calls[0]![0]).toBe(
      '/api/v1/plugin-resources/items?search=%E6%97%A5%E7%A8%8B&limit=100'
    );
  });
  it('initializes only through an explicit command and preserves the existing scope behavior of other APIs', async () => {
    await pluginResourcesApi.initialize();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/plugin-resources/initialize');
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: 'POST', body: '{}' });
    await apiGet('/api/v1/projects');
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/v1/projects?tenantId=management-tenant');
  });
});

it('continues a filtered catalog using its server item cursor without inheriting tenant context', async () => {
  await pluginResourcesApi.browse('read', 'skill', undefined, {
    after: '019f0000-0000-7000-8000-000000000099',
    publisher: 'KeeCo'
  });
  expect(fetchMock.mock.calls[0]![0]).toBe(
    '/api/v1/plugin-resources/items?search=read&category=skill&limit=100&after=019f0000-0000-7000-8000-000000000099&publisher=KeeCo'
  );
});

it('parses usage pagination and impact responses without inheriting another tenant', async () => {
  const id = '019f0000-0000-7000-8000-000000000011';
  const usage = { available: true, records: [], nextCursor: id };
  const impact = {
    installationId: id,
    controlRevision: 3,
    available: false,
    effects: null,
    activeRunIds: [],
    moreActiveRuns: false
  };
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(usage), { status: 200 }));
  await expect(pluginResourcesApi.usage('item/id', undefined, id)).resolves.toEqual(usage);
  expect(fetchMock.mock.calls[0]![0]).toBe(
    `/api/v1/plugin-resources/installations/item%2Fid/usage?after=${id}`
  );
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(impact), { status: 200 }));
  await expect(pluginResourcesApi.uninstallImpact(id)).resolves.toEqual(impact);
  expect(fetchMock.mock.calls[1]![0]).toBe(
    `/api/v1/plugin-resources/installations/${id}/uninstall-impact`
  );
});
it('rejects incomplete usage and uninstall impact rather than presenting them as complete', async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ records: [] }), { status: 200 }));
  await expect(pluginResourcesApi.usage('installation')).rejects.toThrow();
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ available: true, activeRunIds: [] }), { status: 200 })
  );
  await expect(pluginResourcesApi.uninstallImpact('installation')).rejects.toThrow();
});

it('keeps credential metadata requests scoped to the item and configuration without inherited enterprise identity', async () => {
  const reference = '019f0000-0000-7000-8000-000000000001';
  const authorization = '019f0000-0000-7000-8000-000000000002';
  const options = {
    configurationKey: 'credential',
    options: [{ externalAuthorizationId: authorization, label: '已有授权', available: true }],
    selected: null
  };
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(options)));
  await expect(
    pluginResourcesApi.credentialOptions('item', 'credential', reference)
  ).resolves.toEqual(options);
  expect(fetchMock.mock.calls[0]![0]).toBe(
    `/api/v1/plugin-resources/items/item/credential-options?configurationKey=credential&secretRef=${reference}`
  );
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ secretRef: reference })));
  await expect(
    pluginResourcesApi.issueCredentialReference('item', 'credential', authorization)
  ).resolves.toEqual({ secretRef: reference });
  expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({
    configurationKey: 'credential',
    externalAuthorizationId: authorization
  });
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ revoked: true })));
  await pluginResourcesApi.revokeCredentialReference(reference);
  expect(fetchMock.mock.calls[2]![0]).toBe(
    `/api/v1/plugin-resources/credential-references/${reference}/revoke`
  );
  for (const call of fetchMock.mock.calls)
    expect(new Headers(call[1].headers).has('x-tenant-id')).toBe(false);
});

it('reads schema-validated dependency declarations for the explicit host without tenant inheritance', async () => {
  const input = {
    itemId: '019f0000-0000-7000-8000-000000000001',
    versionId: '019f0000-0000-7000-8000-000000000002',
    host: 'desktop' as const
  };
  const result = {
    ...input,
    graph: [
      {
        itemId: input.itemId,
        versionId: input.versionId,
        artifactDigest: 'sha256:' + 'a'.repeat(64),
        name: '本机技能',
        kind: 'skill',
        dependencies: [],
        configuration: []
      }
    ]
  };
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(result), { status: 200 }));
  await expect(pluginResourcesApi.configurationGraph(input)).resolves.toEqual(result);
  expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/plugin-resources/configuration-graph');
  expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual(input);
  expect(new Headers(fetchMock.mock.calls[0]![1].headers).has('X-Tenant-Id')).toBe(false);
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ ...input, graph: [] }), { status: 200 })
  );
  await expect(pluginResourcesApi.configurationGraph(input)).rejects.toThrow();
});

it('requests call continuation for the exact run without mixing the run-list cursor or tenant scope', async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ available: true, records: [], nextCursor: null }), {
      status: 200
    })
  );
  await pluginResourcesApi.usageCalls('installation', 'run', 'call:42');
  const url = new URL(String(fetchMock.mock.calls[0]![0]), 'https://local.invalid');
  expect(url.pathname).toBe('/api/v1/plugin-resources/installations/installation/usage');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    runId: 'run',
    callAfter: 'call:42',
    callLimit: '100'
  });
  expect(new Headers(fetchMock.mock.calls[0]![1].headers).has('X-Tenant-Id')).toBe(false);
});
