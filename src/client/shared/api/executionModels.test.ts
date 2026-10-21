import { afterEach, describe, expect, it, vi } from 'vitest';
import { selfModelsApi } from './endpoints';
import { ApiError } from './errors';
import { apiCommand, apiQuery } from './client';

vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  apiQuery: vi.fn(),
  apiCommand: vi.fn()
}));
afterEach(() => {
  vi.mocked(apiQuery).mockReset();
  vi.mocked(apiCommand).mockReset();
});

describe('execution model directory rollout', () => {
  it('offers authorized shared models to Agent and Workflow authoring', async () => {
    vi.mocked(apiQuery).mockResolvedValueOnce({
      data: [
        {
          id: '0199c000-0000-7000-8000-000000000001',
          modelId: 'shared-model',
          displayName: 'Shared Model',
          providerId: '0199c000-0000-7000-8000-000000000002',
          modelTypes: ['chat'],
          modelFeatures: []
        }
      ]
    });
    await expect(selfModelsApi.listAuthoring()).resolves.toEqual({
      data: [
        {
          id: '0199c000-0000-7000-8000-000000000001',
          modelCatalogId: '0199c000-0000-7000-8000-000000000001',
          modelId: 'shared-model',
          displayName: 'Shared Model',
          providerId: '0199c000-0000-7000-8000-000000000002',
          providerName: '',
          modelTypes: ['chat'],
          modelFeatures: []
        }
      ]
    });
    expect(apiQuery).toHaveBeenCalledWith('/api/self/v1/models', {
      query: { view: 'execution' }
    });
  });

  it('captures an authorized publication pin when an author selects a model', async () => {
    const revision = {
      modelId: 'shared-model',
      catalogId: '0199c000-0000-7000-8000-000000000001',
      ingressProtocol: 'openai.chat',
      revisionDigest: `sha256:${'a'.repeat(64)}`,
      routeRevisionDigest: `sha256:${'b'.repeat(64)}`,
      policyDigest: `sha256:${'c'.repeat(64)}`
    };
    vi.mocked(apiCommand).mockResolvedValueOnce(revision);
    await expect(selfModelsApi.capturePublicationRevision(revision.catalogId)).resolves.toEqual(
      revision
    );
    expect(apiCommand).toHaveBeenCalledWith(
      `/api/v1/models/${revision.catalogId}/publication-revisions`,
      {}
    );
  });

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

it('uses all capabilities only in the model catalogue and preserves the language execution query', async () => {
  vi.mocked(apiQuery).mockResolvedValue({ data: [] });
  await selfModelsApi.listCatalog();
  await selfModelsApi.listExecution();
  expect(apiQuery).toHaveBeenNthCalledWith(1, '/api/self/v1/models', {
    query: { operation: 'all' }
  });
  expect(apiQuery).toHaveBeenNthCalledWith(2, '/api/self/v1/models', {
    query: { view: 'execution' }
  });
});
