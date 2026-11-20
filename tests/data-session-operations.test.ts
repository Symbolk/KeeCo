import { expect, it } from 'vitest';
import { dataSessionOperations } from '../apps/api/src/data-application-policy.js';
import { DATA_APPLICATION_PERMISSIONS } from '../packages/plugins/src/modules/data/application.js';
import { dataChatSchemas } from '@keeco/plugins/builtin/data';

it('declares every executable data operation under the application policy', () => {
  expect([...DATA_APPLICATION_PERMISSIONS].sort()).toEqual(Object.keys(dataChatSchemas).sort());
});

it('keeps undeclared data tools discoverable without treating unset as an allow', () => {
  const state = new Map([
    ['data.read', { mode: 'unset', contexts: [{}] }],
    ['data.query', { mode: 'allow', contexts: [{}] }],
    ['data.remove', { mode: 'deny', contexts: [{}] }],
    ['data.ingest', { mode: 'unset', contexts: [] }]
  ]);
  expect(dataSessionOperations(state)).toEqual(['data.read', 'data.query']);
  expect(state.get('data.read')?.mode).toBe('unset');
});

it('does not expose unknown or missing capability contexts', () => {
  expect(
    dataSessionOperations(new Map([['data.unrecognized', { mode: 'allow', contexts: [{}] }]]))
  ).toEqual([]);
});
