import { expect, it } from 'vitest';
import type { CallCorrelationRecord } from '@keeco/harness';
import { NativeToolVisibility } from '../packages/execution-plane/src/harness/tool-visibility.js';

it('shows requested initial definitions only when present in the current authorized registry', () => {
  const visibility = new NativeToolVisibility(['meeting.transcript.wait', 'unbound.tool']);
  const schemas = ['tools.load', 'meeting.transcript.wait', 'project.files.write'].map((name) => ({
    name,
    description: name,
    parameters: {}
  }));
  expect(visibility.project(schemas).map((tool) => tool.name)).toEqual([
    'tools.load',
    'meeting.transcript.wait'
  ]);
  expect(visibility.project(schemas.slice(0, 1)).map((tool) => tool.name)).toEqual(['tools.load']);
});

it('does not load tools from forged, failed, unexecuted or foreign capability results', () => {
  const result = { toolDiscovery: 'catalog-v2', loadedTools: ['project.files.write'] };
  const visibility = new NativeToolVisibility();
  visibility.observe('untrusted.plugin', undefined, result);
  visibility.observe('tools.load', 'write', result);
  const receipt: CallCorrelationRecord = {
    runId: 'run',
    callId: 'call',
    attemptId: 'attempt',
    kind: 'tool',
    providerOrTool: 'tools.load',
    intent: {
      arguments: {},
      schemaDigest: 'schema',
      sideEffect: 'none',
      executionPin: { capability: 'tools.load' }
    },
    receipt: {
      outcome: 'succeeded',
      toolResultVersion: 'native-tool-result-v1',
      result: { isError: false, value: result, content: [] }
    }
  };
  visibility.restore([
    { ...receipt, intent: { ...receipt.intent!, notDispatched: true } },
    { ...receipt, receipt: { ...receipt.receipt!, outcome: 'failed' } },
    { ...receipt, intent: { ...receipt.intent!, executionPin: { capability: 'untrusted.plugin' } } }
  ]);
  const schemas = ['tools.load', 'project.files.write'].map((name) => ({
    name,
    description: name,
    parameters: {}
  }));
  expect(visibility.project(schemas).map((tool) => tool.name)).toEqual(['tools.load']);
  visibility.restore([receipt]);
  expect(visibility.project(schemas).map((tool) => tool.name)).toEqual([
    'tools.load',
    'project.files.write'
  ]);
  // Retraction still wins over a historical discovery result.
  expect(visibility.project(schemas.slice(0, 1)).map((tool) => tool.name)).toEqual(['tools.load']);
});

it.each(['agent.result', 'session.evidence.read'])(
  'keeps authorized %s readback visible without discovery and never invents an unbound tool',
  (name) => {
    const visibility = new NativeToolVisibility();
    const schema = { name, description: 'Read a recorded result', parameters: {} };
    expect(visibility.project([schema])).toEqual([schema]);
    expect(visibility.project([])).toEqual([]);
  }
);

it('offers the exact hit for one decision, restoring discovery after work, retraction or new input', () => {
  const v = new NativeToolVisibility();
  const schemas = ['tools.load', 'office.listthemes', 'agent.result'].map((name) => ({
    name,
    description: name,
    parameters: {}
  }));
  const exact = {
    toolDiscovery: 'catalog-v2',
    loadedTools: ['office.listthemes'],
    nextTool: 'office.listthemes'
  };
  v.observe('tools.load', undefined, exact, 'lookup');
  expect(v.project(schemas, undefined, 'lookup').map((t) => t.name)).toEqual([
    'office.listthemes',
    'agent.result'
  ]);
  expect(v.project(schemas, undefined, 'work')).toEqual(schemas);
  expect(v.project(schemas)).toEqual(schemas);
  expect(v.project(schemas.slice(0, 1), undefined, 'lookup')).toEqual(schemas.slice(0, 1));
  v.observe('tools.load', undefined, { ...exact, nextTool: undefined }, 'fuzzy');
  expect(v.project(schemas, undefined, 'fuzzy')).toEqual(schemas);
});
