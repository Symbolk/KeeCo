import { beforeEach, expect, it, vi } from 'vitest';
import { scopedMemoryApi } from '@keeco/plugins/builtin/memory/client/api/scopedMemory';
const api = vi.hoisted(() => ({ apiQuery: vi.fn(), apiCommand: vi.fn() }));
vi.mock('@keeco/shared/api/client', () => api);
beforeEach(() => vi.resetAllMocks());

it('sends scope identity without UI labels or permission flags to strict history endpoints', async () => {
  const scope = { kind: 'personal' as const, id: 'owned-scope', label: '个人记忆', writable: true };
  api.apiQuery.mockResolvedValueOnce({ items: [], nextBeforeRevision: null });
  await scopedMemoryApi.historyIndex(scope, { limit: 25 });
  expect(api.apiQuery).toHaveBeenLastCalledWith('/api/v1/memory/document/history/index', {
    query: { kind: 'personal', id: 'owned-scope', limit: 25 }
  });
  api.apiQuery.mockResolvedValueOnce({
    version: {
      revision: 2,
      enabled: true,
      erased: false,
      commandId: null,
      updatedAt: '2026-10-26T00:00:00Z',
      memory: { text: '第二版' }
    }
  });
  await scopedMemoryApi.historyVersion(scope, 2);
  expect(api.apiQuery).toHaveBeenLastCalledWith('/api/v1/memory/document/history/version', {
    query: { kind: 'personal', id: 'owned-scope', revision: 2 }
  });
});
