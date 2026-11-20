import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { workflowInstallationApi } from '@keeco/plugins/builtin/workflows/client/api/workflowInstallations';
import { type WorkflowInstallation } from '@keeco/shared/api/types/workflowInstallations';
import { setActiveTenantScope } from '@keeco/shared/api/tenantScope';
import { setClientApp } from '@keeco/shared/api/clientApp';
import { markSessionAbsent, markSessionPresent } from '@keeco/shared/api/session';

// Wire metadata fixtures only; no model or execution responses.
const fetchResponse = vi.fn();
const row: WorkflowInstallation = {
  id: '019aa1d0-1234-7000-8000-000000000001',
  accountId: 'account',
  tenantId: 'resource',
  workflowId: 'workflow',
  releaseId: 'release',
  runtimeRevisionId: 'runtime',
  runtimeRevisionDigest: `sha256:${'a'.repeat(64)}`,
  status: 'installed',
  version: 2,
  createdAt: '2026-10-29T00:00:00.000Z',
  updatedAt: '2026-10-29T00:00:00.000Z'
};
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
beforeEach(() => {
  vi.stubGlobal('fetch', fetchResponse);
  markSessionPresent();
  setClientApp('admin');
  setActiveTenantScope('selected-management-tenant');
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchResponse.mockReset();
  markSessionAbsent();
  setActiveTenantScope(null);
  setClientApp('app');
});
it('reads all account pages without inheriting management tenant selection', async () => {
  fetchResponse
    .mockResolvedValueOnce(response({ data: [row], nextCursor: row.id }))
    .mockResolvedValueOnce(
      response({ data: [{ ...row, id: 'second', status: 'removed' }], nextCursor: null })
    );
  expect(await workflowInstallationApi.list()).toHaveLength(2);
  const urls = fetchResponse.mock.calls.map((call) => new URL(String(call[0]), 'http://localhost'));
  expect(urls[1]!.searchParams.get('cursor')).toBe(row.id);
  expect(
    urls.every((url) => !url.searchParams.has('tenantId') && !url.searchParams.has('tid'))
  ).toBe(true);
});
it('does not report partial success when a later page loses authorization', async () => {
  fetchResponse
    .mockResolvedValueOnce(response({ data: [row], nextCursor: row.id }))
    .mockResolvedValueOnce(response({ error: { code: 'forbidden' } }, 403));
  await expect(workflowInstallationApi.list()).rejects.toMatchObject({ status: 403 });
});
it('rejects repeated cursors and malformed installation state', async () => {
  fetchResponse
    .mockResolvedValueOnce(response({ data: [row], nextCursor: row.id }))
    .mockResolvedValueOnce(response({ data: [row], nextCursor: row.id }));
  await expect(workflowInstallationApi.list()).rejects.toMatchObject({ status: 502 });
  fetchResponse.mockResolvedValueOnce(
    response({ data: [{ ...row, version: -1 }], nextCursor: null })
  );
  await expect(workflowInstallationApi.list()).rejects.toMatchObject({ status: 502 });
});
it('writes the explicit release and observed version without client account or resource identity', async () => {
  fetchResponse.mockResolvedValue(response(row));
  await workflowInstallationApi.update(row, 'next-release');
  const [, init] = fetchResponse.mock.calls[0]!;
  expect(JSON.parse(String(init.body))).toEqual({ expectedVersion: 2, releaseId: 'next-release' });
  expect(new URL(String(fetchResponse.mock.calls[0]![0]), 'http://localhost').search).toBe('');
});

it('reads local-owner installations and rejects mixed or changed ownership', async () => {
  const { accountId: _accountId, ...fields } = row;
  const local: WorkflowInstallation = { ...fields, ownerId: 'host-owner' };
  fetchResponse.mockResolvedValueOnce(response({ data: [local], nextCursor: null }));
  expect(await workflowInstallationApi.list()).toEqual([local]);
  fetchResponse.mockResolvedValueOnce(
    response({ data: [{ ...local, accountId: 'cloud-account' }], nextCursor: null })
  );
  await expect(workflowInstallationApi.list()).rejects.toMatchObject({ status: 502 });
  fetchResponse.mockResolvedValueOnce(
    response({ installation: { ...local, ownerId: 'other-host' }, spec: {} })
  );
  await expect(workflowInstallationApi.runContract(local)).rejects.toMatchObject({ status: 409 });
});
