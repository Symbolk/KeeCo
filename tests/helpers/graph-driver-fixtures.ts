import { execFileSync } from 'node:child_process';
import type {
  ControlEdge,
  Expression,
  NodeSpec,
  ValueSchema,
  WorkflowSpec
} from '@keeco/contracts/graph-definition';
import { isGraphWorkflowSpec, parseWorkflowSpec } from '@keeco/agent-platform';
import { compileGraphPlan } from '@keeco/agent-runtime/graph';
export const fixtures = JSON.parse(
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
export const scalar = (type: ValueSchema['type']): ValueSchema => ({
  type,
  enum: [],
  properties: [],
  required: []
});
export const string = scalar('string');
export const array: ValueSchema = { ...scalar('array'), items: string };
export const literal = (value: string): Expression => ({
  kind: 'literal',
  literal: { value: { kind: 'string', string: value } }
});
export const ref = (reference: string): Expression => ({ kind: 'ref', ref: { reference } });
export const edge = (
  from: string,
  to: string,
  port = 'success',
  input = 'control'
): ControlEdge => ({
  from: { nodeId: from, port },
  to: { nodeId: to, port: input }
});
export const baseNode = (id: string) => ({
  id,
  kindVersion: 'v1' as const,
  inputs: [],
  outputs: [],
  failurePolicy: {}
});
export const start = (schemaRef = '#/schemas/text'): Extract<NodeSpec, { kind: 'Start' }> => ({
  ...baseNode('start'),
  kind: 'Start',
  config: {},
  outputs: [{ name: 'value', schemaRef }]
});
export const transform = (
  id: string,
  expression = literal(id),
  schemaRef = '#/schemas/text'
): Extract<NodeSpec, { kind: 'Transform' }> => ({
  ...baseNode(id),
  kind: 'Transform',
  config: { transform: { expression } },
  outputs: [{ name: 'value', schemaRef }]
});
export const end = (
  expression = literal('done'),
  schemaRef = '#/schemas/text'
): Extract<NodeSpec, { kind: 'End' }> => ({
  ...baseNode('end'),
  kind: 'End',
  config: {},
  inputs: [{ name: 'answer', schemaRef, expression }]
});
export function definition(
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
export function compile(source: WorkflowSpec) {
  const parsed = parseWorkflowSpec(source);
  if (!isGraphWorkflowSpec(parsed)) throw new Error('expected full graph');
  return compileGraphPlan(parsed);
}
export function branching(parallel = false): WorkflowSpec {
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
export function looping(): WorkflowSpec {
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
