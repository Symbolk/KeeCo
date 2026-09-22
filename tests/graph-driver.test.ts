import { describe, expect, it } from 'vitest';
import type {
  GraphValue,
  GraphDriverState,
  GraphNodeRequest,
  GraphNodeReceipt
} from '@keeco/agent-runtime/graph';
import {
  GraphDriver,
  parseGraphValue,
  encodeGraphValue,
  graphObject,
  reduceGraphLoopValues
} from '@keeco/agent-runtime/graph';
import { parseAgentSpec, isGraphAgentSpec } from '@keeco/agent-platform';
import { compileGraphPlan } from '@keeco/agent-runtime/graph';
import {
  baseNode,
  branching,
  compile,
  definition,
  edge,
  end,
  fixtures,
  literal,
  looping,
  ref,
  scalar,
  start,
  transform
} from './helpers/graph-driver-fixtures.js';

const json = (text: string) => parseGraphValue(text);
function begin(driver: GraphDriver, input = '"hello"') {
  return driver.initial({ runId: 'run', generation: 1, value: json(input) });
}
function advance(driver: GraphDriver, source: GraphDriverState) {
  let state = source;
  for (let i = 0; i < 1000; i++) {
    const next = driver.advance(JSON.parse(JSON.stringify(state)));
    state = next.state;
    if (!next.changed || state.status !== 'running') return state;
  }
  throw new Error('Graph did not yield');
}
function receipt(
  request: GraphNodeRequest,
  outputs: GraphValue,
  port = 'success'
): GraphNodeReceipt {
  return {
    key: request.key,
    runId: request.runId,
    generation: request.generation,
    planDigest: request.planDigest,
    outcome: 'succeeded',
    outputs,
    port
  };
}

describe('durable graph state transitions', () => {
  it('executes pure bindings through a serialized state after every node', () => {
    const plan = compile(
      definition(
        [start(), transform('echo', ref('start.value')), end(ref('echo.value'))],
        [edge('start', 'echo'), edge('echo', 'end')]
      )
    );
    const driver = new GraphDriver(plan);
    const state = advance(driver, begin(driver));
    expect(state).toMatchObject({
      status: 'succeeded',
      output: json('"hello"'),
      pending: [],
      frames: []
    });
    expect(driver.advance(state).changed).toBe(false);
  });

  it.each([false, true])(
    'merges activated branches in their declared scopes (parallel: %s)',
    (parallel) => {
      const driver = new GraphDriver(compile(branching(parallel)));
      const state = advance(driver, begin(driver));
      expect(state.status).toBe('succeeded');
      expect(state.output).toEqual(json(parallel ? '"left"' : '"right"'));
    }
  );

  it('retains the original runnable Agent inputs, pauses at AgentStep and validates its output', () => {
    const source = parseAgentSpec(fixtures.runnableAgent);
    if (!isGraphAgentSpec(source)) throw new Error('Expected graph');
    const driver = new GraphDriver(compileGraphPlan(source));
    let state = advance(driver, begin(driver, '{"question":"写一份报告"}'));
    const [request] = driver.pendingRequests(state);
    expect(request?.node.kind).toBe('AgentStep');
    expect(JSON.parse(encodeGraphValue(request!.input))).toEqual({
      model: 'model-fixture',
      messages: [{ role: 'user', content: '写一份报告' }],
      stream: false
    });
    expect(state.status).toBe('running');
    expect(state.output).toBeNull();
    const result = driver.accept(
      state,
      receipt(request!, json('{"response":{"text":"报告内容","tool_calls":[]}}'))
    );
    state = advance(driver, result.state);
    expect(state.status).toBe('succeeded');
    expect(encodeGraphValue(state.output!)).toContain('报告内容');
  });

  it('keeps external requests from different branches distinct and waits for both before select', () => {
    const source = branching(true);
    source.graph.nodes = source.graph.nodes.map((node) =>
      node.id === 'left' || node.id === 'right'
        ? {
            ...node,
            kind: 'ModelCall',
            config: { modelCall: { modelDependencyId: 'model' } }
          }
        : node
    );
    source.dependencyRequirements = [
      { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
    ];
    const join = source.graph.nodes.find((n) => n.kind === 'Join')!;
    if (join.kind !== 'Join') throw new Error('join');
    join.config.join.mode = 'any';
    join.config.join.merges[0]!.strategy = 'select';
    join.outputs[0]!.schemaRef = '#/schemas/text';
    source.graph.nodes[source.graph.nodes.length - 1] = end(ref('join.value'));
    const driver = new GraphDriver(compile(source));
    let state = advance(driver, begin(driver));
    const requests = driver.pendingRequests(state);
    expect(requests).toHaveLength(2);
    expect(new Set(requests.map((r) => r.key)).size).toBe(2);
    const left = requests.find((r) => r.node.id === 'left')!,
      right = requests.find((r) => r.node.id === 'right')!;
    state = advance(driver, driver.accept(state, receipt(right, json('{"value":"right"}'))).state);
    expect(state.status).toBe('running');
    expect(state.pending).toHaveLength(1);
    state = advance(driver, driver.accept(state, receipt(left, json('{"value":"left"}'))).state);
    expect(state.output).toEqual(json('"left"'));
  });

  it.each(['[]', '["same","same","third"]'])(
    'iterates collection %s without leaking previous body outputs',
    (input) => {
      const driver = new GraphDriver(compile(looping()));
      const state = advance(driver, begin(driver, input));
      expect(state.status).toBe('succeeded');
      expect(state.output).toEqual(json(input));
    }
  );

  it('gives repeated items different call identities and preserves lexical item/index after restart', () => {
    const source = looping();
    source.graph.nodes = source.graph.nodes.map((node) =>
      node.id === 'body'
        ? {
            ...node,
            kind: 'ModelCall',
            inputs: [{ name: 'input', schemaRef: '#/schemas/text', expression: ref('item') }],
            config: { modelCall: { modelDependencyId: 'model' } }
          }
        : node
    );
    source.dependencyRequirements = [
      { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
    ];
    const driver = new GraphDriver(compile(source));
    let state = advance(driver, begin(driver, '["same","same"]'));
    const first = driver.pendingRequests(state)[0]!;
    expect(first.input).toEqual(json('"same"'));
    state = advance(driver, driver.accept(state, receipt(first, json('{"value":"one"}'))).state);
    const second = driver.pendingRequests(state)[0]!;
    expect(second.key).not.toBe(first.key);
    expect(second.path.at(-1)).toMatchObject({ kind: 'iteration', key: '1' });
    expect(second.outputs.some((v) => v.name === 'body')).toBe(false);
    expect(driver.accept(state, receipt(first, json('{"value":"one"}'))).outcome).toBe('duplicate');
    state = advance(driver, driver.accept(state, receipt(second, json('{"value":"two"}'))).state);
    expect(state.output).toEqual(json('["one","two"]'));
  });

  it('rekeys only pending work on rewind and ignores foreign/stale receipts', () => {
    const source = definition(
      [
        start(),
        {
          ...baseNode('model'),
          kind: 'ModelCall',
          outputs: [{ name: 'value', schemaRef: '#/schemas/text' }],
          config: { modelCall: { modelDependencyId: 'model' } }
        },
        end(ref('model.value'))
      ],
      [edge('start', 'model'), edge('model', 'end')]
    );
    source.dependencyRequirements = [
      { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
    ];
    const driver = new GraphDriver(compile(source));
    const old = advance(driver, begin(driver));
    const request = driver.pendingRequests(old)[0]!;
    const next = driver.rebase(old, 2),
      fresh = driver.pendingRequests(next)[0]!;
    expect(fresh.key).not.toBe(request.key);
    expect(fresh.path).toEqual(request.path);
    expect(driver.accept(next, receipt(request, json('{"value":"old"}')))).toEqual({
      outcome: 'stale',
      state: next
    });
    expect(
      driver.accept(next, { ...receipt(fresh, json('{"value":"foreign"}')), runId: 'elsewhere' })
        .outcome
    ).toBe('stale');
    const accepted = driver.accept(next, receipt(fresh, json('{"value":"fresh"}')));
    expect(driver.accept(accepted.state, receipt(fresh, json('{"value":"fresh"}'))).outcome).toBe(
      'duplicate'
    );
    expect(() =>
      driver.accept(accepted.state, receipt(fresh, json('{"value":"conflict"}')))
    ).toThrow(/different data/);
    expect(advance(driver, accepted.state).output).toEqual(json('"fresh"'));
  });

  it('checks exact input and final output schemas, including implicit End passthrough', () => {
    const source = definition([start(), end()], [edge('start', 'end')]);
    source.graph.nodes[1]!.inputs = [];
    const driver = new GraphDriver(compile(source));
    expect(() => begin(driver, '42')).toThrow(/schema/);
    const state = advance(driver, begin(driver));
    expect(state.status).toBe('failed'); // Start emitted an envelope; interface requires a string.
    expect(state.failures.at(-1)?.code).toBe('graph_schema_mismatch');
  });

  it('keeps batch chunks and ordered reductions instead of flattening the input prematurely', () => {
    const source = looping();
    source.graph.schemas.push({
      name: 'batches',
      schema: { ...scalar('array'), items: { ...scalar('array'), items: scalar('string') } }
    });
    source.interface.outputSchemaRef = '#/schemas/batches';
    source.graph.nodes = source.graph.nodes.map((node) =>
      node.kind === 'Loop'
        ? {
            ...node,
            kind: 'Batch',
            outputs: [{ name: 'values', schemaRef: '#/schemas/batches' }],
            config: {
              batch: {
                collection: ref('start.value'),
                itemName: 'item',
                batchSize: 2,
                maxBatches: 1,
                aggregations: [
                  { outputName: 'values', mode: 'collect', sourceReference: 'body.value' }
                ]
              }
            }
          }
        : node.id === 'body'
          ? transform('body', ref('item'), '#/schemas/list')
          : node.kind === 'End'
            ? end(ref('loop.values'), '#/schemas/batches')
            : node
    );
    const driver = new GraphDriver(compile(source));
    expect(advance(driver, begin(driver, '["a","b","c"]')).output).toEqual(
      json('[["a","b"],["c"]]')
    );
  });

  it('does not mutate input state or expose mutable plan data through requests', () => {
    const driver = new GraphDriver(compile(looping()));
    const initial = begin(driver, '["one"]'),
      saved = JSON.stringify(initial);
    advance(driver, initial);
    expect(JSON.stringify(initial)).toBe(saved);
    expect(() => driver.advance({ ...initial, planDigest: 'wrong' })).toThrow(/plan/);
    let touched = false;
    const corrupt = { ...initial };
    Object.defineProperty(corrupt, 'ready', {
      get() {
        touched = true;
        return [];
      },
      enumerable: true
    });
    expect(() => driver.advance(corrupt)).toThrow();
    expect(touched).toBe(false);
  });

  it.each(['Break', 'Continue'] as const)('preserves completed iteration values at %s', (kind) => {
    const source = looping();
    source.graph.nodes.splice(3, 0, { ...baseNode('control'), kind, config: {} });
    source.graph.controlEdges = [
      edge('start', 'loop'),
      edge('loop', 'body', 'body'),
      edge('body', 'control'),
      edge('control', 'loop', 'success', 'continue'),
      edge('loop', 'end', 'done')
    ];
    const driver = new GraphDriver(compile(source));
    const state = advance(driver, begin(driver, '["one","two"]'));
    expect(state.status).toBe('succeeded');
    expect(state.output).toEqual(json(kind === 'Break' ? '["one"]' : '["one","two"]'));
  });

  it('restores outer locals after a nested loop shadows the same item name', () => {
    const source = looping();
    const outer = source.graph.nodes.find((node) => node.kind === 'Loop')!;
    if (outer.kind !== 'Loop') throw new Error('Loop required');
    const inner = structuredClone(outer);
    inner.id = 'inner';
    inner.config.loop.collection = ref('item');
    outer.config.loop.itemKey = ref('index');
    outer.config.loop.aggregations[0]!.sourceReference = 'after.value';
    outer.outputs[0]!.schemaRef = '#/schemas/matrix';
    source.graph.schemas.push({
      name: 'matrix',
      schema: { ...scalar('array'), items: { ...scalar('array'), items: scalar('string') } }
    });
    source.interface.inputSchemaRef = source.interface.outputSchemaRef = '#/schemas/matrix';
    source.graph.nodes = [
      start('#/schemas/matrix'),
      outer,
      inner,
      transform('body', ref('item')),
      transform('after', ref('item'), '#/schemas/list'),
      end(ref('loop.values'), '#/schemas/matrix')
    ];
    source.graph.controlEdges = [
      edge('start', 'loop'),
      edge('loop', 'inner', 'body'),
      edge('inner', 'body', 'body'),
      edge('body', 'inner', 'success', 'continue'),
      edge('inner', 'after', 'done'),
      edge('after', 'loop', 'success', 'continue'),
      edge('loop', 'end', 'done')
    ];
    const driver = new GraphDriver(compile(source));
    const input = '[["a","b"],[],["c"]]';
    const state = advance(driver, begin(driver, input));
    expect(state.status).toBe('succeeded');
    expect(state.output).toEqual(json(input));
  });

  it('runs ToolLoop until its explicit tool-call result is empty, with distinct iteration requests', () => {
    const source = definition(
      [
        start(),
        {
          ...baseNode('loop'),
          kind: 'ToolLoop',
          config: { toolLoop: { toolCalls: ref('body.calls'), maxTurns: 1 } }
        },
        {
          ...baseNode('body'),
          kind: 'ModelCall',
          config: { modelCall: { modelDependencyId: 'model' } },
          outputs: [{ name: 'calls', schemaRef: '#/schemas/list' }]
        },
        end(literal('done'))
      ],
      [
        edge('start', 'loop'),
        edge('loop', 'body', 'body'),
        edge('body', 'loop', 'success', 'continue'),
        edge('loop', 'end', 'done')
      ]
    );
    source.dependencyRequirements = [
      { id: 'model', kind: 'model', revisionDigest: `sha256:${'a'.repeat(64)}` }
    ];
    const driver = new GraphDriver(compile(source));
    let state = advance(driver, begin(driver));
    const first = driver.pendingRequests(state)[0]!;
    state = advance(driver, driver.accept(state, receipt(first, json('{"calls":["next"]}'))).state);
    const second = driver.pendingRequests(state)[0]!;
    expect(second.key).not.toBe(first.key);
    expect(second.path.at(-1)?.key).toBe('1');
    state = advance(driver, driver.accept(state, receipt(second, json('{"calls":[]}'))).state);
    expect(state.status).toBe('succeeded');
    expect(state.output).toEqual(json('"done"'));
  });

  it('uses exact decimal reductions and rejects amplification rather than rounding', () => {
    const reduce = (items: string[]) =>
      reduceGraphLoopValues(
        { outputName: 'sum', mode: 'sum', sourceReference: 'n.v' },
        items.map((s) => json(s))
      );
    expect(encodeGraphValue(reduce(['9007199254740993', '1']))).toBe('9007199254740994');
    expect(encodeGraphValue(reduce(['0.1', '0.2']))).toBe('3e-1');
    expect(encodeGraphValue(reduce(['1e400', '-1e400', '7']))).toBe('7');
    expect(() => reduce(['1e1000000', '1'])).toThrow(/budget/);
    expect(
      reduceGraphLoopValues({ outputName: 'last', mode: 'last', sourceReference: 'n.v' }, [])
    ).toEqual(json('null'));
    expect(graphObject([['empty', json('[]')]])).toEqual(json('{"empty":[]}'));
  });
});
