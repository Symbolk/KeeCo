import assert from 'node:assert/strict';
import test from 'node:test';
import { createModelDocumentationDataSource } from '../documentation/src/components/modelDocumentationData.js';

test('model docs unwrap current detail and graph envelopes while keeping list metadata', async () => {
  const model = { id: 'model', modelId: 'provider/model', inputPricePer1k: 0.002 };
  const graph = { edges: [{ strategy: 'native' }] };
  const source = createModelDocumentationDataSource(async (path) => ({
    data: path.includes('/detail?')
      ? model
      : path.includes('/protocol-route-graph?')
        ? graph
        : [model]
  }));
  assert.deepEqual(await source.list(), [model]);
  assert.deepEqual(await source.detail(model.modelId), model);
  assert.deepEqual(await source.graph(model.modelId), graph);
});

test('model docs also accept bare detail responses', async () => {
  const model = { modelId: 'provider/model', inputPricePer1k: 0 };
  const source = createModelDocumentationDataSource(async () => model);
  assert.deepEqual(await source.detail(model.modelId), model);
});
