import { expect, it } from 'vitest';
import { describeToolForModel } from '@keeco/agent-runtime';
import { defineNativeToolDefinitions } from '../packages/execution-plane/dist/harness/native-tool-bridge.js';

it('keeps the execution name and schema while teaching the declared public identity', () => {
  const definition = defineNativeToolDefinitions({
    specs: [
      {
        id: 'opaque_internal_47',
        description: 'Save a draft.',
        display: { provider: 'Research Studio', operation: 'save' },
        schema: { type: 'object', properties: { content: { type: 'string' } } },
        sideEffect: 'idempotent'
      }
    ],
    runFor: async () => {
      throw new Error('not dispatched');
    },
    invoke: async () => {
      throw new Error('not dispatched');
    }
  })[0]!;
  expect(definition.name).toBe('opaque_internal_47');
  expect(definition.description).toContain('Research Studio');
  expect(definition.description).toContain('"operation":"save"');
  expect(definition.description).not.toContain('opaque_internal_47');
  expect(definition.parameters).toMatchObject({ properties: { content: { type: 'string' } } });
  expect(definition.description).toContain('task-finish summaries');
});

it('does not infer presentation labels for undeclared tools or rewrite user text', () => {
  expect(describeToolForModel('Document foo_bar and its exact API signature.')).toBe(
    'Document foo_bar and its exact API signature.'
  );
});
