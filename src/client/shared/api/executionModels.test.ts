import { afterEach, describe, expect, it, vi } from 'vitest';
import { selfModelsApi } from './endpoints';
import { ApiError } from './errors';
import { apiQuery } from './client';

vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  apiQuery: vi.fn()
}));
afterEach(() => vi.mocked(apiQuery).mockReset());

describe('execution model directory rollout', () => {
  it('falls back only when the older server rejects the new projection', async () => {
    vi.mocked(apiQuery)
      .mockRejectedValueOnce(
        new ApiError(400, 'unsupported view', { code: 'model_list_view_invalid' })
      )
      .mockResolvedValueOnce({ data: [] });
    await expect(selfModelsApi.listExecution()).resolves.toEqual({ data: [] });
    expect(apiQuery).toHaveBeenNthCalledWith(1, '/api/self/v1/models', {
      query: { view: 'execution' }
    });
    expect(apiQuery).toHaveBeenNthCalledWith(2, '/api/self/v1/models');
  });
  it.each([401, 403, 500])('does not retry %s through the full directory', async (status) => {
    const error = new ApiError(status, 'unavailable');
    vi.mocked(apiQuery).mockRejectedValueOnce(error);
    await expect(selfModelsApi.listExecution()).rejects.toBe(error);
    expect(apiQuery).toHaveBeenCalledTimes(1);
  });
});
