#!/usr/bin/env node
// US14 drill — publish the Agent and Workflow market entries (operator
// provisioning over the same public HTTP surfaces the authoring UI uses;
// business runs are then driven through the real UI, never here).
//
// Sequence mirrors tests/cordis-business-acceptance.pg.test.ts:
//   agent:     create → construction-run → plugin-resolutions → validations
//              → admission-decision → release → installation
//   workflow:  create → candidate → plugin-resolutions → validations
//              → admission-decision → production release
// The workflow spec is produced by the same fixtures producer the graph
// suites use (tests/fixtures/agent-definition/from-client.mjs via tsx), then
// shaped like tests/helpers/graph-driver-fixtures.ts definition().
import { execFileSync } from 'node:child_process';

const BASE = process.argv[2] ?? 'http://127.0.0.1:4313';
const EMAIL = process.argv[3] ?? 'us14.drill@example.test';
const PASSWORD = process.argv[4] ?? 'Us14-Drill-2026!run';
const CONSULT_HANDLE = process.argv[5] ?? '01a0f2a3-a547-766c-bb70-032e27f0f5c9';

let cookie = '';
async function call(method, path, body) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(`${method} ${path} → ${response.status}: ${text.slice(0, 400)}`);
  }
  return data?.data ?? data;
}

const login = await call('POST', '/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
console.log('login tenant:', login.tenantId);

// --- identities: consult plugin + fixture model --------------------------------
const plugins = await call('GET', '/api/self/v1/plugins');
const pluginList = Array.isArray(plugins) ? plugins : (plugins.data ?? []);
const plugin = pluginList.find((p) => p.installationHandle === CONSULT_HANDLE);
if (!plugin) throw new Error(`consult installation ${CONSULT_HANDLE} not found`);
console.log('consult plugin:', plugin.pluginKey, 'ops', plugin.abilities ?? '(abilities null)');

const models = await call('GET', '/api/self/v1/models?includePersonalProviders=true');
const modelList = Array.isArray(models) ? models : (models.data ?? []);
const model = modelList.find((m) => m.modelId === 'us14-fixture');
if (!model) throw new Error('us14-fixture model not found');
const modelRevision = await call('POST', `/api/v1/models/${model.id}/publication-revisions`, {});
console.log('model revision:', modelRevision.revisionDigest.slice(0, 24));

const dependencies = [
  { id: 'chat', kind: 'model', revisionDigest: modelRevision.revisionDigest },
  { id: plugin.pluginKey, kind: 'plugin', revisionDigest: plugin.definitionRevisionDigest }
];
const bindings = [{ pluginDependencyId: plugin.pluginKey, operations: ['measure', 'consult'] }];
const selection = {
  selections: [
    {
      bindingId: 'consult-binding',
      package: {
        installationHandle: plugin.installationHandle,
        projectionDigest: plugin.projectionDigest,
        componentKey: plugin.componentKey,
        definitionRevisionDigest: plugin.definitionRevisionDigest
      }
    }
  ]
};

// --- agent entry ----------------------------------------------------------------
const agent = await call('POST', '/api/v1/agents', {
  name: 'US14 演练智能体',
  spec: {
    apiVersion: 'agent.tlaic.io/v1alpha1',
    kind: 'Agent',
    metadata: { key: 'us14-drill', name: 'US14 演练智能体' },
    instructions: { system: 'Use the governed tools before answering.' },
    executionRequirements: {
      networkPolicy: 'isolated',
      deploymentTarget: 'platform',
      sandboxProvider: ''
    },
    dependencyRequirements: dependencies,
    pluginBindings: bindings.map((b) => ({ id: 'consult-binding', ...b })),
    graph: { nodes: [], controlEdges: [] },
    triggerContract: { triggers: [{ id: 'chat', kind: 'conversation' }] }
  }
});
console.log('agent:', agent.id);
const construction = await call('POST', `/api/v1/agents/construction-runs?agentId=${agent.id}`, {
  expectedDraftVersion: 1,
  idempotencyKey: 'us14-drill-agent-build',
  source: { kind: 'native', version: 'native/v1', native: {} }
});
const agentQuery = `agentId=${agent.id}&candidateId=${construction.candidateId}`;
await call('POST', `/api/v1/agents/candidates/plugin-resolutions?${agentQuery}`, selection);
const validations = await call('POST', `/api/v1/agents/candidates/validations?${agentQuery}`, {});
if (!validations.every((v) => v.result === 'passed'))
  throw new Error(`agent validations: ${JSON.stringify(validations)}`);
const admission = await call(
  'POST',
  `/api/v1/agents/candidates/admission-decisions?${agentQuery}`,
  {}
);
const release = await call('POST', `/api/v1/agents/releases?agentId=${agent.id}`, {
  revisionId: admission.revision.id,
  channel: 'stable'
});
await call('POST', '/api/v1/agent-installations', { agentId: agent.id, releaseId: release.id });
const listed = await call('GET', '/api/self/v1/agent-center/agents');
const listedAgents = Array.isArray(listed) ? listed : (listed.data ?? []);
const view = listedAgents.find((a) => a.id === agent.id);
if (!view) throw new Error('published agent missing from the market listing');
console.log('agent published + installed + listed:', view.id, view.name);

// --- workflow entry (graph: start → measure → end) -------------------------------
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
);
const scalar = (type) => ({ type, enum: [], properties: [], required: [] });
const string = scalar('string');
const literal = (value) => ({
  kind: 'literal',
  literal: { value: { kind: 'string', string: value } }
});
const edge = (from, to) => ({
  from: { nodeId: from, port: 'success' },
  to: { nodeId: to, port: 'control' }
});
const baseNode = (id) => ({
  id,
  kindVersion: 'v1',
  inputs: [],
  outputs: [],
  failurePolicy: {}
});
const spec = structuredClone(fixtures.workflow);
spec.interface = { inputSchemaRef: '#/schemas/text', outputSchemaRef: '#/schemas/text' };
spec.graph.nodes = [
  {
    ...baseNode('start'),
    kind: 'Start',
    config: {},
    outputs: [{ name: 'value', schemaRef: '#/schemas/text' }]
  },
  {
    ...baseNode('measure'),
    kind: 'PluginCall',
    config: { pluginCall: { pluginBindingId: 'consult-binding', operation: 'measure' } },
    inputs: [
      { name: 'text', schemaRef: '#/schemas/text', expression: literal('us14-drill-workflow') }
    ]
  },
  {
    ...baseNode('end'),
    kind: 'End',
    config: {},
    inputs: [{ name: 'answer', schemaRef: '#/schemas/text', expression: literal('done') }]
  }
];
spec.graph.controlEdges = [edge('start', 'measure'), edge('measure', 'end')];
spec.graph.schemas = [
  { name: 'text', schema: string },
  { name: 'list', schema: { ...scalar('array'), items: string } }
];
spec.stateContract.slots = [];
spec.dependencyRequirements = dependencies.filter((d) => d.kind === 'plugin');
spec.pluginBindings = [
  { id: 'consult-binding', pluginDependencyId: plugin.pluginKey, operations: ['measure'] }
];
spec.evaluationPolicy.requiredSuites = [];

const workflow = await call('POST', '/api/v1/workflows', { name: 'US14 演练工作流', spec });
console.log('workflow:', workflow.id);
const candidate = await call('POST', `/api/v1/workflows/candidates?workflowId=${workflow.id}`, {});
const wfQuery = `workflowId=${workflow.id}&candidateId=${candidate.candidate.id}`;
await call('POST', `/api/v1/workflows/candidates/plugin-resolutions?${wfQuery}`, selection);
const wfValidation = await call('POST', `/api/v1/workflows/candidates/validations?${wfQuery}`, {});
if (!wfValidation.every((v) => v.result === 'passed'))
  throw new Error(`workflow validations: ${JSON.stringify(wfValidation)}`);
const wfAdmission = await call(
  'POST',
  `/api/v1/workflows/candidates/admission-decisions?${wfQuery}`,
  {}
);
await call('POST', `/api/v1/workflows/releases?workflowId=${workflow.id}`, {
  revisionId: wfAdmission.revision.id,
  channel: 'stable',
  environmentId: 'us14-drill'
});
console.log('workflow released');
console.log(JSON.stringify({ agentId: agent.id, workflowId: workflow.id }, null, 2));
