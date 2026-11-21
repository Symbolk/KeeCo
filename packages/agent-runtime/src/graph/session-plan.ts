import { parseSessionPlan, type SessionPlan, type SessionPlanCall } from '@keeco/contracts';
import type {
  ControlEdge,
  Expression,
  ValueSchema,
  WorkflowNodeSpec,
  WorkflowSpec
} from '@keeco/contracts/graph-definition';
import { parseWorkflowSpec } from '@keeco/contracts/graph-definition-parser';
import { executionValueDigest, type BoundTool } from '../execution/binding.js';
import { compileGraphSource } from './compile.js';

const text: ValueSchema = { type: 'string', enum: [], properties: [], required: [] };
const object = (fields: Record<string, ValueSchema>): ValueSchema => ({
  type: 'object',
  enum: [],
  required: Object.keys(fields),
  properties: Object.entries(fields).map(([name, schema]) => ({ name, schema }))
});
const ref = (reference: string): Expression => ({ kind: 'ref', ref: { reference } });
const literal = (value: string): Expression => ({
  kind: 'literal',
  literal: { value: { kind: 'string', string: value } }
});
const record = (fields: Record<string, Expression>): Expression => ({
  kind: 'object',
  object: { fields: Object.entries(fields).map(([name, value]) => ({ name, value })) }
});
export const sessionPlanOutputs = {
  'session.resource.read': ['resourceId', 'versionRef', 'format', 'digest', 'text'],
  'session.member.result': ['delegationId', 'childRunId', 'resultDigest', 'result']
} as const;

export function compileSessionPlan(raw: SessionPlan, tools: readonly BoundTool[]) {
  const proposal = parseSessionPlan(raw);
  const nodes: WorkflowNodeSpec[] = [];
  const edges: ControlEdge[] = [];
  const schemas = [{ name: 'Text', schema: text }];
  const pins = new Map<string, BoundTool>();
  const scope = new Map<string, string>();
  const base = (id: string) => ({
    id,
    kindVersion: 'v1' as const,
    inputs: [],
    outputs: [],
    failurePolicy: { mode: 'fail' as const }
  });
  const stringPort = (name: string) => ({ name, schemaRef: '#/schemas/Text' });
  const edge = (from: string, to: string, port = 'success', input = 'control') =>
    edges.push({ from: { nodeId: from, port }, to: { nodeId: to, port: input } });
  const visible = (map: Map<string, string>, key: string) => {
    const name = map.get(key);
    if (!name) throw new Error('session_plan_unavailable_reference:' + key);
    return name;
  };
  let count = 0;
  const addCall = (call: SessionPlanCall, map: Map<string, string>) => {
    const pin = tools.find((t) => t.capability === call.op);
    if (!pin || pin.capabilityVersion !== '1.0.0' || pin.plugin || pin.workflow || pin.connector)
      throw new Error('session_plan_operation_unbound:' + call.op);
    pins.set(call.op, pin);
    const inputs = Object.entries(call.args).map(([name, arg]) => {
      if ('input' in arg && !Object.hasOwn(proposal.inputs, arg.input))
        throw new Error('session_plan_unknown_input:' + arg.input);
      const expression =
        'from' in arg
          ? ref(visible(map, arg.from))
          : literal('input' in arg ? proposal.inputs[arg.input]! : arg.literal);
      return { ...stringPort(name.toLowerCase()), expression };
    });
    const id = 'op' + ++count;
    nodes.push({
      ...base(id),
      kind: 'PluginCall',
      inputs,
      outputs: sessionPlanOutputs[call.op].map((name) => stringPort(name.toLowerCase())),
      config: {
        pluginCall: { pluginBindingId: 'sessions', operation: call.op.replaceAll('.', '_') }
      }
    });
    for (const field of sessionPlanOutputs[call.op])
      map.set(call.id + '.' + field, id + '.' + field.toLowerCase());
    return id;
  };
  nodes.push({ ...base('start'), kind: 'Start', outputs: [stringPort('value')], config: {} });
  let tail = 'start';
  for (const [index, step] of proposal.steps.entries()) {
    if (!('parallel' in step)) {
      const id = addCall(step, scope);
      edge(tail, id);
      tail = id;
      continue;
    }
    const fork = 'fork_' + index,
      join = 'join_' + index,
      branches = Object.keys(step.parallel).sort();
    const port = (branch: string) => 'b' + branches.indexOf(branch);
    const joined: Record<string, ValueSchema> = {};
    const sources = [];
    const exports = Object.entries(step.join.export);
    for (const [key, path] of exports) {
      const [branch, node] = path.split('.');
      if (
        !branch ||
        !branches.includes(branch) ||
        scope.has(key) ||
        !step.parallel[branch]!.some((call) => call.id === node)
      )
        throw new Error('session_plan_invalid_export:' + key);
    }
    nodes.push({
      ...base(fork),
      kind: 'Parallel',
      config: { parallel: { branches: branches.map(port), joinNodeId: join } }
    });
    edge(tail, fork);
    for (const branch of branches) {
      const local = new Map(scope);
      let last = fork;
      for (const call of step.parallel[branch]!) {
        const id = addCall(call, local);
        edge(last, id, last === fork ? port(branch) : 'success');
        last = id;
      }
      const fields: Record<string, Expression> = {};
      for (const [key, path] of exports) {
        if (path.startsWith(branch + '.'))
          fields[key] = ref(visible(local, path.slice(branch.length + 1)));
      }
      const schema = object(Object.fromEntries(Object.keys(fields).map((k) => [k, text])));
      const name = 'Branch' + index + port(branch);
      schemas.push({ name, schema });
      const pack = 'pack_' + index + '_' + port(branch);
      nodes.push({
        ...base(pack),
        kind: 'Transform',
        outputs: [{ name: 'value', schemaRef: '#/schemas/' + name }],
        config: { transform: { expression: record(fields) } }
      });
      edge(last, pack);
      edge(pack, join, 'success', port(branch));
      joined[port(branch)] = schema;
      sources.push({ branch: port(branch), sourceReference: pack + '.value' });
    }
    const name = 'Joined' + index;
    schemas.push({ name, schema: object(joined) });
    nodes.push({
      ...base(join),
      kind: 'Join',
      outputs: [{ name: 'value', schemaRef: '#/schemas/' + name }],
      config: {
        join: {
          sourceNodeId: fork,
          mode: 'all',
          branches: branches.map(port),
          merges: [{ outputName: 'value', strategy: 'object', sources }]
        }
      }
    });
    for (const [key, path] of exports)
      scope.set(key, join + '.value.' + port(path.split('.')[0]!) + '.' + key);
    tail = join;
  }
  const fields: Record<string, Expression> = {};
  for (const key of proposal.return) {
    const label = key.replaceAll('.', '_');
    if (Object.hasOwn(fields, label)) throw new Error('session_plan_export_conflict:' + label);
    fields[label] = ref(visible(scope, key));
  }
  schemas.push({
    name: 'Result',
    schema: object(Object.fromEntries(Object.keys(fields).map((k) => [k, text])))
  });
  nodes.push({
    ...base('end'),
    kind: 'End',
    inputs: [{ name: 'result', schemaRef: '#/schemas/Result', expression: record(fields) }],
    config: {}
  });
  edge(tail, 'end');
  if (nodes.length > 64) throw new Error('session_plan_node_limit');
  const operations = [...pins.keys()].sort();
  const definition: WorkflowSpec = {
    apiVersion: 'workflow.tlaic.io/v1alpha1',
    kind: 'Workflow',
    metadata: { key: 'session-plan', name: proposal.title, tags: [] },
    interface: { inputSchemaRef: '#/schemas/Text', outputSchemaRef: '#/schemas/Result' },
    graph: {
      schemaVersion: 'workflow.tlaic.io/v1alpha1',
      entryNodeId: 'start',
      nodes,
      controlEdges: edges,
      schemas,
      limits: { maxNodeRuns: 64, maxWallTimeSeconds: 120 }
    },
    pluginBindings: [
      {
        id: 'sessions',
        pluginDependencyId: 'session_ops',
        operations: operations.map((op) => op.replaceAll('.', '_'))
      }
    ],
    dependencyRequirements: [
      {
        id: 'session_ops',
        kind: 'plugin',
        revisionDigest: executionValueDigest(operations.map((op) => pins.get(op)))
      }
    ],
    stateContract: { slots: [] },
    triggerContract: {
      triggers: [{ id: 'manual', kind: 'manual', inputSchemaRef: '#/schemas/Text' }]
    },
    executionRequirements: { maxNodeRuns: 64, maxWallTimeSeconds: 120, networkPolicy: 'denied' },
    evaluationPolicy: { requiredSuites: [] },
    observabilityPolicy: { traceLevel: 'node', logRetentionDays: 30, metrics: [] }
  };
  const compiled = compileGraphSource(parseWorkflowSpec(definition));
  if (!compiled.ok)
    throw new Error(
      compiled.diagnostics.map((d) => d.code + ' ' + d.path + ': ' + d.message).join('\n')
    );
  return {
    plan: compiled.plan,
    tools: operations.map((op) => pins.get(op)!),
    digests: compiled.digests
  };
}
