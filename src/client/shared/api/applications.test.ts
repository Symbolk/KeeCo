import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applicationsApi } from './applications';
import { setActiveTenantScope } from './tenantScope';
import {
  applicationFixture,
  applicationInstallationFixture,
  applicationInstallationDetailFixture,
  applicationCapabilityFixture
} from '../test/application-fixtures';
const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  setActiveTenantScope('unrelated-management-tenant');
});
it('requests the server-derived session projection without sending a client capability declaration', async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([applicationCapabilityFixture])));
  expect(
    await applicationsApi.capabilities(applicationInstallationFixture.id, undefined, 'session')
  ).toEqual([applicationCapabilityFixture]);
  expect(fetchMock.mock.calls[0]![0]).toBe(
    `/api/v1/applications/installations/${applicationInstallationFixture.id}/capabilities?usage=session`
  );
  expect(fetchMock.mock.calls[0]![1].body).toBeUndefined();
});
afterEach(() => {
  setActiveTenantScope(null);
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
it('uses only standard application routes and the authenticated owner, never management scope', async () => {
  for (const value of [
    [applicationFixture],
    applicationFixture,
    [applicationInstallationFixture],
    applicationInstallationDetailFixture,
    []
  ])
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(value)));
  await applicationsApi.browse();
  await applicationsApi.detail(applicationFixture.app.id);
  await applicationsApi.installations();
  await applicationsApi.installationDetail(applicationInstallationFixture.id);
  await applicationsApi.contributions();
  for (const [path, options] of fetchMock.mock.calls) {
    expect(path).toMatch(/^\/api\/v1\/applications/);
    expect(path).not.toContain('tenantId');
    expect(new Headers(options.headers).has('x-tenant-id')).toBe(false);
  }
});
it('refuses the retired manifest response instead of mapping it to an AppItem', async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify([{ item: { name: 'old' }, version: { manifest: {} } }]))
  );
  await expect(applicationsApi.browse()).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it('submits package bytes only and preserves the exact installation revision for mutations', async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(applicationFixture)));
  const bundle = { files: [{ path: 'app.yaml', base64: 'c2NoZW1hVmVyc2lvbjogMQo=' }] };
  await applicationsApi.create(bundle);
  expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
    package: bundle,
    visibility: 'owner'
  });
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(applicationInstallationFixture)));
  await applicationsApi.control(applicationInstallationFixture.id, {
    action: 'disable',
    expectedRevision: 8
  });
  expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({
    action: 'disable',
    expectedRevision: 8
  });
});
it('rejects a detail which substitutes another application or version for the installed release', async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        ...applicationInstallationDetailFixture,
        installation: {
          ...applicationInstallationFixture,
          requestedVersionId: applicationInstallationFixture.id
        }
      })
    )
  );
  await expect(
    applicationsApi.installationDetail(applicationInstallationFixture.id)
  ).rejects.toThrow();
});
