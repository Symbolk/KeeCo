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

it('lists host job IDs separately from resource IDs without exposing hidden cases', async () => {
  const { optimizationTools } =
    await import('../packages/execution-plane/dist/optimization-tools.js');
  const host = {
    registry: {
      list: () => [
        { command: 'skill-optimize', kind: 'skill', title: '技能优化', titleEn: 'Skill Optimizer' }
      ]
    },
    catalog: async () => ({ skills: [{ id: 'resource-id', name: 'Research' }], suites: [] }),
    service: {
      list: async () => [
        {
          id: 'host-job-id',
          version: 3,
          kind: 'skill',
          state: 'collecting',
          origin: { requirement: 'Improve citations' },
          baseline: { entityId: 'resource-id', name: 'Research' },
          suite: { holdout: ['SECRET_CASE'] }
        },
        { id: 'other-kind', kind: 'agent' }
      ]
    }
  } as unknown as Parameters<typeof optimizationTools>[0];
  const catalog = optimizationTools(host).find((t) => t.name === 'skill_optimize_catalog')!;
  const output = await catalog.run(
    { tenantId: 'tenant', userId: 'user', sessionId: 'session' },
    {}
  );
  expect(output).toMatchObject({
    jobs: [{ id: 'host-job-id', version: 3, targetId: 'resource-id' }]
  });
  expect(JSON.stringify(output)).not.toMatch(/SECRET_CASE|other-kind/);
});
