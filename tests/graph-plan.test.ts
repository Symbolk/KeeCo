import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type {
  ControlEdge,
  Expression,
  NodeSpec,
  ValueSchema,
  WorkflowSpec
} from '@keeco/contracts/graph-definition';
import {
  isGraphAgentSpec,
  isGraphWorkflowSpec,
  parseAgentSpec,
  parseWorkflowSpec
} from '@keeco/agent-platform';
import {
  compileGraphPlan,
  compileGraphSource,
  graphControlInputs,
  graphControlOutputs,
  verifyGraphPlan
} from '@keeco/agent-runtime/graph';

const fixtures = JSON.parse(
  execFileSync(
    process.execPath,
    [
      'node_modules/tsx/dist/cli.mjs',
      '--tsconfig',
      'src/client/tsconfig.json',
      'tests/fixtures/agent-definition/from-client.mjs'
    ],
    { encoding: 'utf8' }
  )
) as Record<string, unknown>;
const scalar = (type: ValueSchema['type']): ValueSchema => ({
  type,
  enum: [],
  properties: [],
  required: []
});
const string = scalar('string');
const array: ValueSchema = { ...scalar('array'), items: string };
const literal = (value: string): Expression => ({
  kind: 'literal',
  literal: { value: { kind: 'string', string: value } }
});
const ref = (reference: string): Expression => ({ kind: 'ref', ref: { reference } });
const edge = (from: string, to: string, port = 'success', input = 'control'): ControlEdge => ({
  from: { nodeId: from, port },
  to: { nodeId: to, port: input }
});
const baseNode = (id: string) => ({
  id,
  kindVersion: 'v1' as const,
  inputs: [],
  outputs: [],
  failurePolicy: {}
});
const start = (schemaRef = '#/schemas/text'): NodeSpec => ({
  ...baseNode('start'),
  kind: 'Start',
  config: {},
  outputs: [{ name: 'value', schemaRef }]
});
const transform = (
  id: string,
  expression = literal(id),
  schemaRef = '#/schemas/text'
): NodeSpec => ({
  ...baseNode(id),
  kind: 'Transform',
  config: { transform: { expression } },
  outputs: [{ name: 'value', schemaRef }]
});
const end = (
  expression = literal('done'),
  schemaRef = '#/schemas/text'
): Extract<NodeSpec, { kind: 'End' }> => ({
  ...baseNode('end'),
  kind: 'End',
  config: {},
  inputs: [{ name: 'answer', schemaRef, expression }]
});
function definition(
  nodes: NodeSpec[],
  controlEdges: ControlEdge[],
  input = 'text',
  output = 'text'
): WorkflowSpec {
  const source = structuredClone(fixtures.workflow) as WorkflowSpec;
  source.interface = {
    inputSchemaRef: `#/schemas/${input}`,
    outputSchemaRef: `#/schemas/${output}`
  };
  source.graph.nodes = nodes as WorkflowSpec['graph']['nodes'];
  source.graph.controlEdges = controlEdges;
  source.graph.schemas = [
    { name: 'text', schema: string },
    { name: 'list', schema: array }
  ];
  source.stateContract.slots = [];
  source.dependencyRequirements = [];
  source.pluginBindings = [];
  return source;
}
function compile(source: WorkflowSpec) {
  const parsed = parseWorkflowSpec(source);
  if (!isGraphWorkflowSpec(parsed)) throw new Error('expected full graph');
  return compileGraphPlan(parsed);
}
function branching(parallel = false): WorkflowSpec {
  const fork: NodeSpec = parallel
    ? {
        ...baseNode('fork'),
        kind: 'Parallel',
        config: { parallel: { branches: ['yes', 'no'], joinNodeId: 'join' } }
      }
    : {
        ...baseNode('fork'),
        kind: 'Condition',
        config: {
          condition: {
            selectionMode: 'firstMatch',
            branches: [
              {
                name: 'yes',
                predicate: {
                  kind: 'literal',
                  literal: { value: { kind: 'boolean', boolean: false } }
                }
              }
            ],
            defaultPort: 'no'
          }
        }
      };
  const join: NodeSpec = {
    ...baseNode('join'),
    kind: 'Join',
    outputs: [{ name: 'value', schemaRef: parallel ? '#/schemas/joined' : '#/schemas/text' }],
    config: {
      join: {
        sourceNodeId: 'fork',
        mode: parallel ? 'all' : 'any',
        branches: ['yes', 'no'],
        merges: [
          {
            outputName: 'value',
            strategy: parallel ? 'object' : 'select',
            sources: [
              { branch: 'yes', sourceReference: 'left.value' },
              { branch: 'no', sourceReference: 'right.value' }
            ]
          }
        ]
      }
    }
  };
  const spec = definition(
    [
      start(),
      fork,
      transform('left'),
      transform('right'),
      join,
      end(ref(parallel ? 'join.value.yes' : 'join.value'))
    ],
    [
      edge('start', 'fork'),
      edge('fork', 'left', 'yes'),
      edge('fork', 'right', 'no'),
      edge('left', 'join', 'success', 'yes'),
      edge('right', 'join', 'success', 'no'),
      edge('join', 'end')
    ]
  );
  if (parallel)
    spec.graph.schemas.push({
      name: 'joined',
      schema: {
        ...scalar('object'),
        properties: [
          { name: 'yes', schema: string },
          { name: 'no', schema: string }
        ],
        required: ['yes', 'no']
      }
    });
  return spec;
}
function looping(): WorkflowSpec {
  const loop: NodeSpec = {
    ...baseNode('loop'),
    kind: 'Loop',
    outputs: [{ name: 'values', schemaRef: '#/schemas/list' }],
    config: {
      loop: {
        collection: ref('start.value'),
        itemName: 'item',
        itemKey: ref('item'),
        maxIterations: 0,
        maxConcurrency: 1,
        aggregations: [{ outputName: 'values', mode: 'collect', sourceReference: 'body.value' }]
      }
    }
  };
  return definition(
    [
      start('#/schemas/list'),
      loop,
      transform('body', ref('item')),
      end(ref('loop.values'), '#/schemas/list')
    ],
    [
      edge('start', 'loop'),
      edge('loop', 'body', 'body'),
      edge('body', 'loop', 'success', 'continue'),
      edge('loop', 'end', 'done')
    ],
    'list',
    'list'
  );
}

describe('graph plan compilation from frozen authoring contracts', () => {
  for (const name of [
    'agent',
    'sandboxAgent',
    'runnableAgent',
    'workflow',
    'sandboxWorkflow',
    'runnableWorkflow'
  ])
    it(`compiles ${name} as static data without claiming runtime admission`, () => {
      const spec = name.toLowerCase().includes('workflow')
        ? parseWorkflowSpec(fixtures[name])
        : parseAgentSpec(fixtures[name]);
      if (!isGraphAgentSpec(spec) && !isGraphWorkflowSpec(spec)) throw new Error('graph required');
      const plan = compileGraphPlan(spec);
      expect(verifyGraphPlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
      expect(plan.entryNodeId).toBe('start');
      expect(Object.isFrozen(plan.definition.graph.nodes)).toBe(true);
      if (name.startsWith('runnable')) {
        const model = plan.nodes.find(
          ({ node }) => node.kind === 'ModelCall' || node.kind === 'AgentStep'
        )!;
        expect(model.dependencyIds).toEqual(
          spec.dependencyRequirements.filter(({ kind }) => kind === 'model').map(({ id }) => id)
        );
        expect(model.dataDependencies).toEqual(['start']);
      }
    });
  it('binds plan bytes, dependencies, branches and source while detaching mutable inputs', () => {
    const spec = branching();
    const plan = compile(spec);
    const reorder = (value: unknown): unknown =>
      value && typeof value === 'object'
        ? Array.isArray(value)
          ? value.map(reorder)
          : Object.fromEntries(
              Object.entries(value)
                .reverse()
                .map(([key, item]) => [key, reorder(item)])
            )
        : value;
    expect(compile(reorder(spec) as WorkflowSpec).digest).toBe(plan.digest);
    expect(compile(structuredClone(spec)).digest).toBe(plan.digest);
    spec.graph.nodes[2]!.displayName = 'changed';
    expect(compile(spec).digest).not.toBe(plan.digest);
    expect(plan.definition.graph.nodes[2]!.displayName).toBeUndefined();
    const corrupt = JSON.parse(JSON.stringify(plan));
    corrupt.nodes[2].availableOutputs.push('right');
    expect(() => verifyGraphPlan(corrupt)).toThrowError(
      expect.objectContaining({ code: 'graph_plan_structure' })
    );
    corrupt.version = 'keeco-graph-plan/v999';
    expect(() => verifyGraphPlan(corrupt)).toThrow();
  });
});

describe('control structure and path-scoped availability', () => {
  it('joins mutually exclusive branches without treating a literal false as an unset draft', () => {
    const plan = compile(branching());
    expect(plan.joins[0]?.mode).toBe('any');
    expect(plan.nodes.find(({ node }) => node.id === 'join')?.dataDependencies).toEqual([]);
    expect(plan.nodes.find(({ node }) => node.id === 'join')?.branchDependencies).toEqual([
      { branch: 'yes', nodeIds: ['left'] },
      { branch: 'no', nodeIds: ['right'] }
    ]);
    expect(plan.nodes.find(({ node }) => node.id === 'end')?.availableOutputs).toEqual([
      'join',
      'start'
    ]);
  });
  it('only exposes both parallel branch outputs after an all join', () => {
    const spec = branching(true);
    spec.graph.nodes[5]!.inputs[0]!.expression = ref('left.value');
    expect(compile(spec).nodes.at(-1)?.availableOutputs).toContain('left');
    const join = spec.graph.nodes[4]!;
    if (join.kind !== 'Join') throw new Error('join');
    join.config.join.mode = 'any';
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_scope' }));
  });
  it('rejects a sibling reference even though it is a declared graph output', () => {
    const spec = branching();
    spec.graph.nodes[2] = transform(
      'left',
      ref('right.value')
    ) as WorkflowSpec['graph']['nodes'][number];
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_scope' }));
  });
  it('does not expose a failed node output to its error handler', () => {
    const action = transform('action');
    action.failurePolicy = { mode: 'errorPort' };
    const spec = definition(
      [start(), action, transform('handler', ref('action.value')), end()],
      [
        edge('start', 'action'),
        edge('action', 'end'),
        edge('action', 'handler', 'error'),
        edge('handler', 'end')
      ]
    );
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_scope' }));
  });
  for (const mutation of [
    'missing-port',
    'duplicate-edge',
    'cycle',
    'unreachable',
    'missing-end',
    'wrong-join',
    'join-bypass'
  ] as const)
    it(`rejects ${mutation}`, () => {
      const spec = branching();
      if (mutation === 'missing-port') spec.graph.controlEdges.pop();
      if (mutation === 'duplicate-edge') spec.graph.controlEdges.push(spec.graph.controlEdges[0]!);
      if (mutation === 'cycle') spec.graph.controlEdges[5] = edge('join', 'left');
      if (mutation === 'unreachable')
        spec.graph.nodes.push(transform('orphan') as WorkflowSpec['graph']['nodes'][number]);
      if (mutation === 'missing-end') spec.graph.nodes.pop();
      if (mutation === 'wrong-join')
        spec.graph.controlEdges[3] = edge('left', 'join', 'success', 'no');
      if (mutation === 'join-bypass') spec.graph.controlEdges[3] = edge('left', 'end');
      expect(() => compile(spec)).toThrowError(
        expect.objectContaining({ code: 'graph_plan_control' })
      );
    });
  it('retains failure output ports and distinguishes loop and join input ports', () => {
    const spec = looping();
    expect(graphControlInputs(spec.graph.nodes[1]!)).toEqual(['control', 'continue']);
    expect(graphControlOutputs(spec.graph.nodes[1]!)).toEqual(['body', 'done']);
    const branch = branching().graph.nodes[1]!;
    branch.failurePolicy.mode = 'errorPort';
    expect(graphControlOutputs(branch)).toEqual(['yes', 'no', 'error']);
  });
});

describe('loop scopes and reducers', () => {
  it('accepts an empty literal collection without inventing body values', () => {
    const spec = looping();
    const loop = spec.graph.nodes[1]!;
    if (loop.kind !== 'Loop') throw new Error('loop');
    loop.config.loop.collection = { kind: 'array', array: { items: [] } };
    const plan = compile(spec);
    expect(
      plan.nodes
        .find(({ node }) => node.id === 'body')
        ?.localSchemas.find(({ name }) => name === 'item')?.schema
    ).toBeNull();
  });
  it('keeps nested collection locals lexical and only publishes each completed aggregate', () => {
    const spec = looping();
    const outer = spec.graph.nodes[1]!;
    if (outer.kind !== 'Loop') throw new Error('loop');
    const inner = structuredClone(outer);
    inner.id = 'inner';
    inner.config.loop.collection = ref('item');
    outer.config.loop.itemKey = ref('index');
    outer.config.loop.aggregations[0] = {
      outputName: 'values',
      mode: 'concat',
      sourceReference: 'inner.values'
    };
    spec.graph.nodes.splice(2, 0, inner);
    spec.graph.nodes[0]!.outputs[0]!.schemaRef = '#/schemas/nested';
    spec.interface.inputSchemaRef = '#/schemas/nested';
    spec.graph.schemas.push({ name: 'nested', schema: { ...scalar('array'), items: array } });
    spec.graph.controlEdges = [
      edge('start', 'loop'),
      edge('loop', 'inner', 'body'),
      edge('inner', 'body', 'body'),
      edge('body', 'inner', 'success', 'continue'),
      edge('inner', 'loop', 'done', 'continue'),
      edge('loop', 'end', 'done')
    ];
    const plan = compile(spec);
    const body = plan.nodes.find(({ node }) => node.id === 'body')!;
    expect(body.loopOwners).toEqual(['loop', 'inner']);
    expect(body.localSchemas.find(({ name }) => name === 'item')?.schema?.type).toBe('string');
    expect(
      plan.nodes
        .find(({ node }) => node.id === 'inner')
        ?.localSchemas.find(({ name }) => name === 'item')?.schema?.type
    ).toBe('array');
    expect(plan.nodes.find(({ node }) => node.id === 'end')?.availableOutputs).toEqual([
      'loop',
      'start'
    ]);
  });
  it('compiles collection locals, loop completion and body-scoped aggregation', () => {
    const plan = compile(looping());
    const body = plan.nodes.find(({ node }) => node.id === 'body')!;
    expect(body.loopOwners).toEqual(['loop']);
    expect(body.localSchemas.map(({ name }) => name)).toEqual(['item', 'index']);
    expect(body.dataDependencies).toEqual([]);
    expect(plan.nodes.find(({ node }) => node.id === 'loop')?.dataDependencies).toEqual(['start']);
    expect(plan.nodes.find(({ node }) => node.id === 'loop')?.completionDependencies).toEqual([
      'body'
    ]);
    expect(plan.nodes.at(-1)?.availableOutputs).toEqual(['loop', 'start']);
  });
  it('does not expose an aggregate inside its own body or a body value after the loop', () => {
    for (const reference of ['loop.values', 'body.value']) {
      const spec = looping();
      if (reference === 'loop.values')
        spec.graph.nodes[2] = transform(
          'body',
          ref(reference),
          '#/schemas/list'
        ) as WorkflowSpec['graph']['nodes'][number];
      else spec.graph.nodes[3]!.inputs[0]!.expression = ref(reference);
      expect(() => compile(spec)).toThrowError(
        expect.objectContaining({ code: 'graph_plan_scope' })
      );
    }
  });
  it('rejects foreign continuations, escaping bodies and unscoped Continue', () => {
    const foreign = looping();
    foreign.graph.controlEdges[2] = edge('body', 'end');
    expect(() => compile(foreign)).toThrow();
    const escaped = looping();
    escaped.graph.nodes[2]!.failurePolicy.mode = 'errorPort';
    escaped.graph.controlEdges.push(edge('body', 'end', 'error'));
    expect(() => compile(escaped)).toThrowError(
      expect.objectContaining({ code: 'graph_plan_control' })
    );
    const loose: NodeSpec = { ...baseNode('loose'), kind: 'Continue', config: {} };
    expect(() =>
      compile(definition([start(), loose, end()], [edge('start', 'loose'), edge('loose', 'end')]))
    ).toThrow();
  });
  it('checks aggregation types and does not read optional branches as guaranteed iteration results', () => {
    const spec = looping();
    const loop = spec.graph.nodes[1]!;
    if (loop.kind !== 'Loop') throw new Error('loop');
    loop.config.loop.aggregations[0]!.mode = 'sum';
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_type' }));
  });
});

describe('typed references, declarations and compilation bounds', () => {
  it('uses the exact numeric domain when checking integer literals and fallback values', () => {
    const numeric: Expression = {
      kind: 'literal',
      literal: { value: { kind: 'number', number: '9007199254740993' } }
    };
    const spec = definition(
      [start(), transform('integer', numeric, '#/schemas/Integer'), end()],
      [edge('start', 'integer'), edge('integer', 'end')]
    );
    spec.graph.schemas.push({ name: 'Integer', schema: scalar('integer') });
    expect(compile(spec).nodes[1]?.node.id).toBe('integer');
    const node = spec.graph.nodes[1]!;
    node.failurePolicy = {
      mode: 'defaultValue',
      defaults: [{ output: 'value', value: { kind: 'number', number: '1.25' } }]
    };
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_type' }));
    node.failurePolicy.defaults![0]!.value = { kind: 'number', number: '9007199254740993' };
    expect(compile(spec).nodes[1]?.node.failurePolicy.mode).toBe('defaultValue');
  });
  it('validates object join shape and rejects branch labels referring to another branch', () => {
    const spec = branching(true);
    const plan = compile(spec);
    expect(plan.joins[0]?.mode).toBe('all');
    const join = spec.graph.nodes[4]!;
    if (join.kind !== 'Join') throw new Error('join');
    join.config.join.merges[0]!.sources[0]!.sourceReference = 'right.value';
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_scope' }));
  });
  it('requires last-iteration reducers to accept the empty-collection null result', () => {
    const spec = looping();
    const loop = spec.graph.nodes[1]!;
    if (loop.kind !== 'Loop') throw new Error('loop');
    loop.config.loop.aggregations[0]!.mode = 'last';
    loop.outputs[0]!.schemaRef = '#/schemas/text';
    spec.graph.nodes[3] = end();
    spec.interface.outputSchemaRef = '#/schemas/text';
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_type' }));
    spec.graph.schemas.push({ name: 'NullableText', schema: { ...string, nullable: true } });
    loop.outputs[0]!.schemaRef = '#/schemas/NullableText';
    expect(compile(spec).loops).toHaveLength(1);
  });
  it('checks map lexical scope and rejects a declared output type mismatch', () => {
    const mapped: Expression = {
      kind: 'map',
      map: { source: ref('start.value'), itemName: 'item', value: ref('item') }
    };
    const spec = definition(
      [
        start('#/schemas/list'),
        transform('map', mapped, '#/schemas/list'),
        end(ref('map.value'), '#/schemas/list')
      ],
      [edge('start', 'map'), edge('map', 'end')],
      'list',
      'list'
    );
    expect(compile(spec).nodes[1]?.dataDependencies).toEqual(['start']);
    spec.graph.nodes[1]!.outputs[0]!.schemaRef = '#/schemas/text';
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_type' }));
  });
  it('requires coalesce for optional properties when the consumer requires text', () => {
    const object: ValueSchema = {
      ...scalar('object'),
      properties: [{ name: 'optional', schema: string }]
    };
    const spec = definition(
      [
        start('#/schemas/object'),
        transform('read', ref('start.value.optional')),
        end(ref('read.value'))
      ],
      [edge('start', 'read'), edge('read', 'end')],
      'object'
    );
    spec.graph.schemas.push({ name: 'object', schema: object });
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_type' }));
    spec.graph.nodes[1] = transform('read', {
      kind: 'coalesce',
      coalesce: { values: [ref('start.value.optional'), literal('fallback')] }
    }) as WorkflowSpec['graph']['nodes'][number];
    expect(compile(spec).nodes[1]?.dataDependencies).toEqual(['start']);
  });
  it('checks pinned dependency kind and plugin operation bindings', () => {
    const spec = structuredClone(fixtures.runnableWorkflow) as WorkflowSpec;
    spec.dependencyRequirements[0]!.kind = 'skill';
    expect(() => compile(spec)).toThrowError(
      expect.objectContaining({ code: 'graph_plan_dependency' })
    );
    const plugin: NodeSpec = {
      ...baseNode('plugin'),
      kind: 'PluginCall',
      config: { pluginCall: { pluginBindingId: 'binding', operation: 'send' } }
    };
    const tool = definition(
      [start(), plugin, end()],
      [edge('start', 'plugin'), edge('plugin', 'end')]
    );
    tool.dependencyRequirements = [
      { id: 'plugin-dep', kind: 'plugin', revisionDigest: `sha256:${'a'.repeat(64)}` }
    ];
    tool.pluginBindings = [
      { id: 'binding', pluginDependencyId: 'plugin-dep', operations: ['read'] }
    ];
    expect(() => compile(tool)).toThrowError(
      expect.objectContaining({ code: 'graph_plan_dependency' })
    );
    tool.pluginBindings[0]!.operations.push('send');
    expect(compile(tool).nodes[1]?.dependencyIds).toEqual(['plugin-dep']);
    const sourceDigests = () => {
      const parsed = parseWorkflowSpec(tool);
      if (!isGraphWorkflowSpec(parsed)) throw new Error('expected graph workflow');
      return compileGraphSource(parsed);
    };
    const legacy = sourceDigests();
    tool.pluginBindings[0]!.packageSource = { installationHandle: 'first', componentKey: 'tool' };
    const first = sourceDigests();
    tool.pluginBindings[0]!.packageSource.installationHandle = 'second';
    const second = sourceDigests();
    expect(legacy.ok && first.ok && second.ok).toBe(true);
    if (legacy.ok && first.ok && second.ok) {
      expect(first.digests.capabilityDigest).not.toBe(legacy.digests.capabilityDigest);
      expect(first.digests.capabilityDigest).not.toBe(second.digests.capabilityDigest);
      expect(first.digests.definitionDigest).not.toBe(second.digests.definitionDigest);
    }
  });
  it('rejects duplicate schemas and self references', () => {
    const spec = definition(
      [start(), transform('self', ref('self.value')), end()],
      [edge('start', 'self'), edge('self', 'end')]
    );
    expect(() => compile(spec)).toThrowError(expect.objectContaining({ code: 'graph_plan_scope' }));
    spec.graph.schemas.push(spec.graph.schemas[0]!);
    expect(() => compile(spec)).toThrowError(
      expect.objectContaining({ code: 'graph_plan_structure' })
    );
  });
  it('bounds definitions and never invokes accessor payloads', () => {
    const spec = definition([start(), end()], [edge('start', 'end')]);
    let invoked = false;
    Object.defineProperty(spec, 'metadata', {
      enumerable: true,
      get() {
        invoked = true;
        throw new Error('getter');
      }
    });
    expect(() => compileGraphPlan(spec)).toThrowError(
      expect.objectContaining({ code: 'graph_plan_structure' })
    );
    expect(invoked).toBe(false);
    const nonJson = definition([start(), end()], [edge('start', 'end')]);
    Object.setPrototypeOf(nonJson.metadata, new Date());
    expect(() => compileGraphPlan(nonJson)).toThrowError(
      expect.objectContaining({ code: 'graph_plan_structure' })
    );
    const oversized = definition([start(), end()], [edge('start', 'end')]);
    oversized.metadata.name = 'x'.repeat(2 * 1024 * 1024 + 1);
    expect(() => compileGraphPlan(oversized)).toThrowError(
      expect.objectContaining({ code: 'graph_plan_budget' })
    );
  });
});
