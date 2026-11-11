import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiQuery, apiRequest } from '@keeco/shared/api';
import { useFileCatalogOperation } from './fileCatalogOperations';
vi.mock('@keeco/shared/api', () => ({ apiQuery: vi.fn(), apiRequest: vi.fn() }));
vi.mock('../../shared/pluginUI/fileNavigation', () => ({ useFileBrowserNavigation: () => null }));
beforeEach(() => vi.clearAllMocks());
it('uses a committed receipt after a lost response without creating a second command', async () => {
  vi.mocked(apiQuery)
    .mockResolvedValueOnce({ version: 'one' })
    .mockResolvedValueOnce({ id: 'original', kind: 'document', name: 'notes.md' });
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error('network lost'));
  const { result } = renderHook(() => useFileCatalogOperation());
  await expect(result.current('create-file', undefined, null, 'notes.md')).resolves.toBe(true);
  expect(apiRequest).toHaveBeenCalledOnce();
});
it('retains command identity across ambiguous retries and only refreshes version after confirmed CAS absence', async () => {
  vi.mocked(apiQuery)
    .mockResolvedValueOnce({ version: 'one' })
    .mockRejectedValueOnce(new Error('receipt unavailable'))
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ version: 'two' });
  vi.mocked(apiRequest)
    .mockRejectedValueOnce(new Error('unknown'))
    .mockRejectedValueOnce(Object.assign(new Error('conflict'), { status: 409 }))
    .mockResolvedValueOnce({ id: 'original' });
  const { result } = renderHook(() => useFileCatalogOperation());
  await expect(result.current('create-file', undefined, null, 'notes.md')).rejects.toThrow(
    'unknown'
  );
  await expect(result.current('create-file', undefined, null, 'notes.md')).rejects.toThrow(
    'conflict'
  );
  await expect(result.current('create-file', undefined, null, 'notes.md')).resolves.toBe(true);
  const bodies = vi
    .mocked(apiRequest)
    .mock.calls.map((call) => call[1]?.body as { commandId: string; expectedVersion: string });
  expect(new Set(bodies.map((body) => body.commandId)).size).toBe(1);
  expect(bodies.map((body) => body.expectedVersion)).toEqual(['one', 'one', 'two']);
});
it('does not downgrade unavailable command authority to an unguarded operation', async () => {
  vi.mocked(apiQuery).mockRejectedValueOnce(
    Object.assign(new Error('unavailable'), { status: 503 })
  );
  const { result } = renderHook(() => useFileCatalogOperation());
  await expect(result.current('create-file', undefined, null, 'notes.md')).rejects.toThrow(
    'unavailable'
  );
  expect(apiRequest).not.toHaveBeenCalled();
});
