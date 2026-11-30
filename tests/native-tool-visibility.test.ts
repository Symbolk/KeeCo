import { expect, it } from 'vitest';
import { sealModelDispatchInput, type CallCorrelationRecord } from '@keeco/harness';
import { NativeToolVisibility } from '../packages/execution-plane/src/harness/tool-visibility.js';

const schema = (name: string) => ({ name, description: name, parameters: {} });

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
  visibility.restore(
    [
      { ...receipt, intent: { ...receipt.intent!, notDispatched: true } },
      { ...receipt, receipt: { ...receipt.receipt!, outcome: 'failed' } },
      {
        ...receipt,
        intent: { ...receipt.intent!, executionPin: { capability: 'untrusted.plugin' } }
      }
    ],
    'session'
  );
  const schemas = ['tools.load', 'project.files.write'].map((name) => ({
    name,
    description: name,
    parameters: {}
  }));
  expect(visibility.project(schemas).map((tool) => tool.name)).toEqual(['tools.load']);
  visibility.restore([receipt], 'session');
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

it('keeps discovery offered and appends newly visible definitions', () => {
  const v = new NativeToolVisibility(['office.read']);
  // The registry hands definitions over sorted by name.
  const schemas = [
    'agent.result',
    'documents.export',
    'office.listthemes',
    'office.read',
    'tools.load'
  ].map((name) => ({ name, description: name, parameters: {} }));
  const names = () => v.project(schemas).map((tool) => tool.name);
  const start = ['agent.result', 'office.read', 'tools.load'];
  expect(names()).toEqual(start);
  // An exact hit still leaves discovery available for the same decision.
  v.observe('tools.load', undefined, {
    toolDiscovery: 'catalog-v2',
    loadedTools: ['office.listthemes'],
    nextTool: 'office.listthemes'
  });
  expect(names()).toEqual([...start, 'office.listthemes']);
  // A later load sorts before the earlier one by name, yet lands after it: the
  // definitions already sent stay byte-identical at the front of the request.
  v.observe('tools.load', undefined, {
    toolDiscovery: 'catalog-v2',
    loadedTools: ['documents.export', 'office.read', 'office.listthemes']
  });
  expect(names()).toEqual([...start, 'office.listthemes', 'documents.export']);
  // Retraction removes a definition without reordering the rest.
  expect(
    v.project(schemas.filter((tool) => tool.name !== 'office.listthemes')).map((t) => t.name)
  ).toEqual([...start, 'documents.export']);
  // A definition that becomes visible without a load is appended as well.
  const later = { name: 'catalog.consult', description: 'consult', parameters: {} };
  expect(
    v.project([later, ...schemas], new Set(['catalog.consult'])).map((tool) => tool.name)
  ).toEqual([...start, 'office.listthemes', 'documents.export', 'catalog.consult']);
});

it('gives an operation a position only when it first appears in a request', () => {
  const v = new NativeToolVisibility();
  const load = schema('tools.load');
  const delayed = schema('documents.export');
  const ready = schema('office.read');
  v.project([load]);
  v.observe('tools.load', undefined, {
    toolDiscovery: 'catalog-v2',
    loadedTools: [delayed.name, ready.name]
  });
  expect(v.project([delayed, load], undefined, false)).toEqual([load, delayed]);
  expect(v.project([ready, load])).toEqual([load, ready]);
  expect(v.project([delayed, ready, load])).toEqual([load, ready, delayed]);
  expect(v.project([delayed, load])).toEqual([load, delayed]);
});

it('restores model request order through delayed visibility and retraction', () => {
  const receipt = (callId: string, loadedTools: string[]): CallCorrelationRecord => ({
    runId: 'run',
    callId,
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
      result: {
        isError: false,
        value: { toolDiscovery: 'catalog-v2', loadedTools },
        content: []
      }
    }
  });
  const delayed = schema('documents.export');
  const ready = schema('office.read');
  const load = schema('tools.load');
  const schemas = [delayed, ready, load];
  const model = (
    callId: string,
    tools: typeof schemas,
    purpose?: 'tool-review'
  ): CallCorrelationRecord => ({
    runId: 'run',
    callId,
    attemptId: 'attempt',
    kind: 'model',
    providerOrTool: 'model',
    modelInput: sealModelDispatchInput({ sessionId: 'session', tools, purpose })
  });
  const v = new NativeToolVisibility();
  v.restore(
    [
      model('initial', [load]),
      receipt('first', [delayed.name]),
      receipt('second', [ready.name]),
      model('review', [load, delayed], 'tool-review'),
      model('first-visible', [load, ready]),
      model('retracted', [load])
    ],
    'session'
  );
  expect(v.project(schemas)).toEqual([load, ready, delayed]);

  // Replaying a request saved by the previous ordering rule still uses its recorded order.
  v.restore([model('legacy-order', [load, delayed, ready])], 'session');
  expect(v.project(schemas)).toEqual([load, delayed, ready]);
});
