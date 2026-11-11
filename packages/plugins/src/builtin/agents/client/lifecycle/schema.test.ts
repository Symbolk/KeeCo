/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AGENT_API_VERSION,
  AGENT_GRAPH_SCHEMA_VERSION,
  AGENT_KIND,
  AGENT_NATIVE_NODE_KINDS,
  CANONICAL_COMPILER_VERSION,
  DEPENDENCY_KINDS,
  EXPERIENCE_SURFACE_KINDS,
  EXPRESSION_KINDS,
  FAILURE_MODES,
  JOIN_MERGE_STRATEGIES,
  LOOP_AGGREGATION_MODES,
  NODE_KIND_VERSION,
  PREDICATE_SELECTION_MODES,
  SCALAR_KINDS,
  SCHEMA_FORMATS,
  SCHEMA_TYPES,
  TRIGGER_KINDS,
  WORKFLOW_API_VERSION,
  WORKFLOW_KIND,
  WORKFLOW_SCHEMA_VERSION,
  type AgentNodeSpec,
  type AgentSpec,
  type FailureDefault,
  type FailureMode,
  type IntentDetectorConfig,
  type JsonOperationConfig,
  type KnowledgeRetrieveConfig,
  type ModelParameters,
  type TextOperationConfig,
  type ValueSchema,
  type WorkflowNodeSpec,
  type WorkflowSpec
} from './types';
import {
  fingerprintAgentSpecDraft,
  fingerprintWorkflowSpecDraft,
  parseAgentSpec,
  parseValueSchema,
  parseWorkflowSpec,
  stableCanonicalJSON,
  stableCanonicalWorkflowJSON
} from './schema';

interface ContractGolden {
  agentApiVersion: string;
  agentKind: string;
  agentGraphVersion: string;
  canonicalCompilerVersion: string;
  nodeKindVersion: string;
  nodeKinds: string[];
  expressionKinds: string[];
  schemaTypes: string[];
  schemaFormats: string[];
  scalarKinds: string[];
  loopAggregationModes: string[];
  joinMergeStrategies: string[];
  failureModes: string[];
  predicateSelectionModes: string[];
  triggerKinds: string[];
  experienceSurfaceKinds: string[];
  dependencyKinds: string[];
}

interface CanonicalGolden {
  compilerVersion: string;
  schemaVersion: string;
  digest: string;
  canonical: AgentSpec;
}

function readGolden<T>(name: string): T {
  const path = resolve(
    dirname(fileURLToPath(import.meta.url)),
    // Frozen contract goldens captured from the retired Go backend; they stay
    // the frontend's behavioral baseline until the Node runtime claims them.
    '../../../../../../../src/client/testdata',
    name
  );
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

const contractGolden = readGolden<ContractGolden>('agent-spec-contract.golden.json');
const canonicalGolden = readGolden<CanonicalGolden>('canonical-agent-spec.golden.json');

function cloneCanonical(): AgentSpec {
  return structuredClone(canonicalGolden.canonical);
}

function cloneArtifactCanonical(): AgentSpec {
  const spec = cloneCanonical();
  const nodeIndex = spec.graph.nodes.findIndex(({ kind }) => kind === 'AgentStep');
  const node = spec.graph.nodes[nodeIndex];
  if (node?.kind !== 'AgentStep') {
    throw new Error('canonical fixture requires an AgentStep node');
  }
  spec.graph.nodes[nodeIndex] = {
    ...node,
    kind: 'ArtifactExecution',
    config: {
      artifactExecution: {
        artifactDependencyId: 'artifact-worker',
        serviceName: 'api',
        configuration: [
          {
            name: 'MODE',
            value: {
              kind: 'literal',
              literal: { value: { kind: 'string', string: 'safe' } }
            }
          },
          {
            name: 'API_TOKEN',
            secretRef: 'secret://support-agent/api-token'
          }
        ]
      }
    }
  } satisfies AgentNodeSpec;
  return spec;
}

describe('canonical AgentSpec contract', () => {
  it('keeps TypeScript catalogs byte-for-byte aligned with Go and OpenAPI', () => {
    expect({
      agentApiVersion: AGENT_API_VERSION,
      agentKind: AGENT_KIND,
      agentGraphVersion: AGENT_GRAPH_SCHEMA_VERSION,
      canonicalCompilerVersion: CANONICAL_COMPILER_VERSION,
      nodeKindVersion: NODE_KIND_VERSION,
      nodeKinds: AGENT_NATIVE_NODE_KINDS,
      expressionKinds: EXPRESSION_KINDS,
      schemaTypes: SCHEMA_TYPES,
      schemaFormats: SCHEMA_FORMATS,
      scalarKinds: SCALAR_KINDS,
      loopAggregationModes: LOOP_AGGREGATION_MODES,
      joinMergeStrategies: JOIN_MERGE_STRATEGIES,
      failureModes: FAILURE_MODES,
      predicateSelectionModes: PREDICATE_SELECTION_MODES,
      triggerKinds: TRIGGER_KINDS,
      experienceSurfaceKinds: EXPERIENCE_SURFACE_KINDS,
      dependencyKinds: DEPENDENCY_KINDS
    }).toEqual(contractGolden);
  });

  it('produces the same canonical JSON and SHA-256 digest as Go', async () => {
    const canonical = await fingerprintAgentSpecDraft(canonicalGolden.canonical);

    expect(canonical.compilerVersion).toBe(canonicalGolden.compilerVersion);
    expect(canonical.schemaVersion).toBe(canonicalGolden.schemaVersion);
    expect(canonical.json).toBe(stableCanonicalJSON(canonicalGolden.canonical));
    expect(canonical.digest).toBe(canonicalGolden.digest);
  });

  it('preserves the backend golden fingerprint without Web Crypto', async () => {
    vi.stubGlobal('crypto', {});
    try {
      const canonical = await fingerprintAgentSpecDraft(canonicalGolden.canonical);
      expect(canonical.digest).toBe(canonicalGolden.digest);
      expect(canonical.json).toBe(stableCanonicalJSON(canonicalGolden.canonical));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fingerprints a workflow with the canonical protocol bytes without Web Crypto', async () => {
    vi.stubGlobal('crypto', {});
    try {
      const spec = messageReplyWorkflow();
      const result = await fingerprintWorkflowSpecDraft(spec);
      const preimage = `${result.compilerVersion}\n${spec.apiVersion}\n${stableCanonicalWorkflowJSON(spec)}`;
      expect(result.digest).toBe(`sha256:${createHash('sha256').update(preimage).digest('hex')}`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('normalizes bounded user-facing node names without changing unnamed nodes', () => {
    const spec = cloneCanonical();
    const namedNode = spec.graph.nodes[1] as unknown as Record<string, unknown>;
    namedNode.displayName = '  识别高风险请求  ';

    const normalized = JSON.parse(stableCanonicalJSON(spec)) as AgentSpec;
    expect((normalized.graph.nodes[1] as unknown as Record<string, unknown>).displayName).toBe(
      '识别高风险请求'
    );

    const cleared = cloneCanonical();
    (cleared.graph.nodes[1] as unknown as Record<string, unknown>).displayName = '   ';
    expect(
      Object.hasOwn(
        (JSON.parse(stableCanonicalJSON(cleared)) as AgentSpec).graph.nodes[1] as unknown as Record<
          string,
          unknown
        >,
        'displayName'
      )
    ).toBe(false);

    const tooLong = cloneCanonical();
    (tooLong.graph.nodes[1] as unknown as Record<string, unknown>).displayName = '智'.repeat(81);
    expect(() => parseAgentSpec(tooLong)).toThrow(/displayName must be at most 80 characters/);

    const multiline = cloneCanonical();
    (multiline.graph.nodes[1] as unknown as Record<string, unknown>).displayName = '识别\n风险';
    expect(() => parseAgentSpec(multiline)).toThrow(/displayName must be a single line/);
  });

  it('accepts node-local agent instructions while keeping the AgentStep config closed', () => {
    const spec = cloneCanonical();
    const agentStep = spec.graph.nodes.find(({ kind }) => kind === 'AgentStep');
    if (agentStep?.kind !== 'AgentStep') {
      throw new Error('canonical fixture requires an AgentStep node');
    }
    agentStep.config.agentStep.instructions = '只依据已提供的信息回答。';

    expect(parseAgentSpec(spec).graph.nodes.find(({ kind }) => kind === 'AgentStep')).toMatchObject(
      {
        config: {
          agentStep: {
            instructions: '只依据已提供的信息回答。'
          }
        }
      }
    );

    const unknown = structuredClone(spec) as unknown as {
      graph: { nodes: Array<Record<string, unknown>> };
    };
    const unknownAgentStep = unknown.graph.nodes.find((node) => node.kind === 'AgentStep');
    const agentStepConfig = (unknownAgentStep?.config as Record<string, unknown>)
      .agentStep as Record<string, unknown>;
    agentStepConfig.unboundedToolAccess = true;
    expect(() => parseAgentSpec(unknown)).toThrow(/unboundedToolAccess/);
  });

  it('accepts bounded user-facing schema descriptions', () => {
    const spec = cloneCanonical();
    const schema = spec.graph.schemas[0]!.schema;
    schema.description = '试运行输入';
    schema.properties[0]!.schema.description = '用户问题';

    expect(parseAgentSpec(spec).graph.schemas[0]!.schema).toMatchObject({
      description: '试运行输入',
      properties: [
        {
          schema: {
            description: '用户问题'
          }
        }
      ]
    });

    schema.properties[0]!.schema.description = '智'.repeat(501);
    expect(() => parseAgentSpec(spec)).toThrow(/description must be at most 500 characters/);
  });

  it('accepts an AgentStep with an explicit model and an optional plugin allow-list', () => {
    const spec = cloneCanonical();
    const modelIndex = spec.graph.nodes.findIndex(({ kind }) => kind === 'AgentStep');
    if (spec.graph.nodes[modelIndex]?.kind !== 'AgentStep') {
      throw new Error('canonical fixture requires an AgentStep node');
    }

    const parsed = parseAgentSpec(spec);
    expect(parsed.graph.nodes[modelIndex]).toMatchObject({
      kind: 'AgentStep',
      config: {
        agentStep: {
          modelDependencyId: 'model-primary',
          maxTurns: 6,
          tools: [
            {
              pluginBindingId: 'search',
              operation: 'query'
            }
          ]
        }
      }
    });

    const withoutTools = structuredClone(spec);
    const agentStep = withoutTools.graph.nodes[modelIndex];
    if (agentStep?.kind !== 'AgentStep') throw new Error('fixture requires AgentStep');
    agentStep.config.agentStep.tools = [];
    expect(parseAgentSpec(withoutTools).graph.nodes[modelIndex]).toMatchObject({
      kind: 'AgentStep',
      config: {
        agentStep: {
          tools: []
        }
      }
    });

    const legacyTurnField = structuredClone(spec);
    const legacyTurnStep = legacyTurnField.graph.nodes[modelIndex];
    if (legacyTurnStep?.kind !== 'AgentStep') throw new Error('fixture requires AgentStep');
    legacyTurnStep.config.agentStep.maxTurns = 17;
    expect(() => parseAgentSpec(legacyTurnField)).not.toThrow();

    const localizedDescription = structuredClone(spec);
    const localizedStep = localizedDescription.graph.nodes[modelIndex];
    if (localizedStep?.kind !== 'AgentStep') throw new Error('fixture requires AgentStep');
    localizedStep.config.agentStep.tools[0]!.description = '智'.repeat(1024);
    expect(() => parseAgentSpec(localizedDescription)).not.toThrow();
    localizedStep.config.agentStep.tools[0]!.description = '智'.repeat(1025);
    expect(() => parseAgentSpec(localizedDescription)).toThrow(/between 1 and 1024 characters/);
  });

  it('validates the extended ModelParameters contract on AgentStep nodes', () => {
    // The ModelCall side shares the identical validation block and is covered
    // against a real WorkflowSpec fixture in the admin canvas tests.
    const spec = cloneCanonical();
    const agentStep = spec.graph.nodes.find(({ kind }) => kind === 'AgentStep');
    if (agentStep?.kind !== 'AgentStep') {
      throw new Error('canonical fixture requires an AgentStep node');
    }

    agentStep.config.agentStep.parameters = {
      temperatureMilli: 700,
      topPMilli: 900,
      maxOutputTokens: 512,
      frequencyPenaltyMilli: -2000,
      presencePenaltyMilli: 2000,
      topK: 1000,
      responseFormat: 'json_object'
    };
    expect(parseAgentSpec(spec).graph.nodes.find(({ kind }) => kind === 'AgentStep')).toMatchObject(
      {
        config: {
          agentStep: {
            parameters: {
              frequencyPenaltyMilli: -2000,
              presencePenaltyMilli: 2000,
              topK: 1000,
              responseFormat: 'json_object'
            }
          }
        }
      }
    );

    const rejectAgentStepParameters = (parameters: Record<string, unknown>, pattern: RegExp) => {
      const mutated = cloneCanonical();
      const node = mutated.graph.nodes.find(({ kind }) => kind === 'AgentStep');
      if (node?.kind !== 'AgentStep') {
        throw new Error('canonical fixture requires an AgentStep node');
      }
      node.config.agentStep.parameters = parameters as unknown as ModelParameters;
      expect(() => parseAgentSpec(mutated)).toThrow(pattern);
    };

    rejectAgentStepParameters({ frequencyPenaltyMilli: -2001 }, /frequencyPenaltyMilli/);
    rejectAgentStepParameters({ frequencyPenaltyMilli: 2001 }, /frequencyPenaltyMilli/);
    rejectAgentStepParameters({ presencePenaltyMilli: -2500 }, /presencePenaltyMilli/);
    rejectAgentStepParameters({ topK: 1001 }, /topK/);
    rejectAgentStepParameters({ topK: -1 }, /topK/);
    rejectAgentStepParameters({ responseFormat: 'json' }, /responseFormat/);
    rejectAgentStepParameters({ seed: 7 }, /seed/);
  });

  it('gives semantically identical authoring projections one revision identity', async () => {
    const guidedForm = cloneCanonical();
    const canvas = cloneCanonical();
    const imported = cloneCanonical();

    delete guidedForm.graph.nodes[0]!.failurePolicy.mode;
    canvas.graph.nodes[0]!.failurePolicy.mode = 'fail';
    canvas.metadata.tags.reverse();
    canvas.graph.nodes.reverse();
    canvas.graph.controlEdges.reverse();
    canvas.graph.schemas.reverse();
    canvas.pluginBindings.reverse();
    canvas.stateContract.slots.reverse();
    canvas.triggerContract.triggers.reverse();
    canvas.experience.surfaces.reverse();
    canvas.evaluationPolicy.requiredSuites.reverse();
    canvas.observabilityPolicy.metrics.reverse();
    canvas.dependencyRequirements.reverse();

    imported.pluginBindings[0]?.operations.reverse();
    imported.instructions.guardrails.reverse();

    const identities = await Promise.all(
      [guidedForm, canvas, imported].map((spec) => fingerprintAgentSpecDraft(spec))
    );

    expect(new Set(identities.map(({ digest }) => digest))).toEqual(
      new Set([canonicalGolden.digest])
    );
    expect(new Set(identities.map(({ json }) => json)).size).toBe(1);
  });

  it('rejects workflow-only branching and unsupported compensation behavior in AgentSpec', () => {
    const workflowOnly = cloneCanonical() as unknown as {
      graph: { nodes: Array<Record<string, unknown>> };
    };
    workflowOnly.graph.nodes[0]!.kind = 'Condition';
    expect(() => parseAgentSpec(workflowOnly)).toThrow(/Condition/);

    const compensationMode = cloneCanonical() as unknown as {
      graph: { nodes: Array<{ failurePolicy: Record<string, unknown> }> };
    };
    compensationMode.graph.nodes[0]!.failurePolicy.mode = 'compensate';
    expect(() => parseAgentSpec(compensationMode)).toThrow(/compensate/);
  });

  it('keeps editor layout, selection, zoom, panels, history, and source outside AgentSpec', async () => {
    const spec = cloneCanonical();
    const canvasDraft = {
      spec,
      editor: {
        layout: { start: { x: 80, y: 120 } },
        selection: ['start'],
        zoom: 1.6,
        panels: ['catalog', 'inspector'],
        history: ['move:start']
      }
    };
    const importedDraft = {
      spec,
      source: { kind: 'git', repository: 'https://example.invalid/agent.git' }
    };

    const [canvasIdentity, importedIdentity] = await Promise.all([
      fingerprintAgentSpecDraft(canvasDraft.spec),
      fingerprintAgentSpecDraft(importedDraft.spec)
    ]);

    expect(canvasIdentity.digest).toBe(importedIdentity.digest);
    expect(() => parseAgentSpec({ ...spec, sourceKind: 'git' })).toThrow(/sourceKind/);
    expect(() => parseAgentSpec({ ...spec, editor: canvasDraft.editor })).toThrow(/editor/);
    expect(() =>
      parseAgentSpec({ ...spec, graph: { ...spec.graph, workflowType: 'Workflow' } })
    ).toThrow(/workflowType/);
  });

  it('rejects unknown nodes, arbitrary expressions, and mutable dependencies at import', () => {
    const unknownNode = cloneCanonical() as unknown as {
      graph: { nodes: Array<Record<string, unknown>> };
    };
    unknownNode.graph.nodes[0]!.kind = 'PythonScript';
    expect(() => parseAgentSpec(unknownNode)).toThrow(/PythonScript/);

    const arbitraryExpression = cloneCanonical() as unknown as {
      graph: { nodes: Array<Record<string, unknown>> };
    };
    const nodeWithInput = arbitraryExpression.graph.nodes.find(
      (node) => Array.isArray(node.inputs) && node.inputs.length > 0
    );
    const firstInput = (nodeWithInput?.inputs as unknown as Array<Record<string, unknown>>)[0]!;
    firstInput.expression = {
      kind: 'javascript',
      source: 'return process.env.SECRET'
    };
    expect(() => parseAgentSpec(arbitraryExpression)).toThrow(/javascript/);

    const mutableDependency = cloneCanonical();
    mutableDependency.dependencyRequirements[0]!.revisionDigest = 'worker:latest';
    expect(() => parseAgentSpec(mutableDependency)).toThrow(/worker:latest/);

    const generatedSkillIdentity = cloneCanonical();
    generatedSkillIdentity.dependencyRequirements.push({
      id: 'skill-project-KJDcynLTDH7D',
      kind: 'skill',
      revisionDigest: `sha256:${'a'.repeat(64)}`
    });
    expect(() => parseAgentSpec(generatedSkillIdentity)).not.toThrow();

    const unsafeDependencyIdentity = cloneCanonical();
    unsafeDependencyIdentity.dependencyRequirements[0]!.id = 'skill.project';
    expect(() => parseAgentSpec(unsafeDependencyIdentity)).toThrow(
      /invalid stable dependency identifier/
    );
  });

  it('rejects plaintext secret configuration in ArtifactExecution', () => {
    const spec = cloneArtifactCanonical();
    const artifactNode = spec.graph.nodes.find(({ kind }) => kind === 'ArtifactExecution');
    expect(artifactNode).toBeDefined();
    const configuration = artifactNode?.config.artifactExecution?.configuration;
    configuration?.push({
      name: 'API_TOKEN',
      value: {
        kind: 'literal',
        literal: {
          value: {
            kind: 'string',
            string: 'sk-this-is-a-plaintext-secret'
          }
        }
      }
    });

    expect(() => parseAgentSpec(spec)).toThrow(/API_TOKEN/);
  });

  it('rejects plaintext secrets anywhere and non-portable scalar encodings', () => {
    const secret = cloneCanonical();
    secret.metadata.description = 'Never expose credential sk-live-012345678901234567890123.';
    expect(() => parseAgentSpec(secret)).toThrow(/metadata\/description/);

    const decimal = cloneCanonical();
    const decimalInput = decimal.graph.nodes.find(({ inputs }) => inputs.length > 0)?.inputs[0];
    expect(decimalInput).toBeDefined();
    decimalInput!.expression = {
      kind: 'literal',
      literal: { value: { kind: 'number', number: '1.00' } }
    };
    expect(() => parseAgentSpec(decimal)).toThrow(/non-canonical decimal/);

    const integer = cloneCanonical();
    const integerInput = integer.graph.nodes.find(({ inputs }) => inputs.length > 0)?.inputs[0];
    expect(integerInput).toBeDefined();
    integerInput!.expression = {
      kind: 'literal',
      literal: {
        value: { kind: 'integer', integer: Number.MAX_SAFE_INTEGER + 1 }
      }
    };
    expect(() => parseAgentSpec(integer)).toThrow(/safe integer/);

    const enumScalar = cloneCanonical();
    const stringSchema = enumScalar.graph.schemas.find(({ schema }) => schema.type === 'string');
    expect(stringSchema).toBeDefined();
    stringSchema!.schema.enum = [{ kind: 'number', number: '1.00' }];
    expect(() => parseAgentSpec(enumScalar)).toThrow(/non-canonical decimal/);

    const ambiguousIdentifier = cloneCanonical();
    ambiguousIdentifier.metadata.key = 'support.agent';
    expect(() => parseAgentSpec(ambiguousIdentifier)).toThrow(/support\.agent/);

    const malformedSecretRef = cloneArtifactCanonical();
    const malformedArtifact = malformedSecretRef.graph.nodes.find(
      ({ kind }) => kind === 'ArtifactExecution'
    );
    const secretBinding =
      malformedArtifact?.kind === 'ArtifactExecution'
        ? malformedArtifact.config.artifactExecution.configuration.find(
            ({ name }) => name === 'API_TOKEN'
          )
        : undefined;
    expect(secretBinding).toBeDefined();
    if (secretBinding !== undefined && 'secretRef' in secretBinding) {
      secretBinding.secretRef = 'secret://../../api-token';
    }
    expect(() => parseAgentSpec(malformedSecretRef)).toThrow(/governed secret/);

    const ordinaryLookingSecret = cloneArtifactCanonical();
    const ordinaryArtifact = ordinaryLookingSecret.graph.nodes.find(
      ({ kind }) => kind === 'ArtifactExecution'
    );
    if (ordinaryArtifact?.kind === 'ArtifactExecution') {
      ordinaryArtifact.config.artifactExecution.configuration.push({
        name: 'API_KEY',
        value: {
          kind: 'literal',
          literal: { value: { kind: 'string', string: 'hunter2' } }
        }
      });
    }
    expect(() => parseAgentSpec(ordinaryLookingSecret)).toThrow(/API_KEY/);

    const invalidFormat = cloneCanonical();
    invalidFormat.graph.schemas[0]!.schema.type = 'integer';
    invalidFormat.graph.schemas[0]!.schema.format = 'uri';
    invalidFormat.graph.schemas[0]!.schema.properties = [];
    invalidFormat.graph.schemas[0]!.schema.required = [];
    expect(() => parseAgentSpec(invalidFormat)).toThrow(/format/);

    const redundantNullable = cloneCanonical();
    redundantNullable.graph.schemas[0]!.schema.type = 'null';
    redundantNullable.graph.schemas[0]!.schema.nullable = true;
    redundantNullable.graph.schemas[0]!.schema.properties = [];
    redundantNullable.graph.schemas[0]!.schema.required = [];
    expect(() => parseAgentSpec(redundantNullable)).toThrow(/nullable/);
  });
});

function intentDetectorWorkflow(config: IntentDetectorConfig): WorkflowSpec {
  const requestSchema: ValueSchema = {
    type: 'object',
    properties: [
      { name: 'text', schema: { type: 'string', properties: [], required: [], enum: [] } }
    ],
    required: [],
    enum: []
  };
  return {
    apiVersion: WORKFLOW_API_VERSION,
    kind: WORKFLOW_KIND,
    metadata: {
      key: 'intent-detector-coverage',
      name: '意图识别覆盖',
      description: 'shared schema coverage',
      tags: []
    },
    interface: {
      inputSchemaRef: '#/schemas/Request',
      outputSchemaRef: '#/schemas/Response'
    },
    graph: {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      entryNodeId: 'start',
      nodes: [
        {
          id: 'start',
          kind: 'Start',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [],
          failurePolicy: {},
          config: {}
        },
        {
          id: 'detect',
          kind: 'IntentDetector',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [
            { name: 'intent', schemaRef: '#/schemas/Response' },
            { name: 'text', schemaRef: '#/schemas/Response' }
          ],
          failurePolicy: {},
          config: { intentDetector: config }
        },
        {
          id: 'end',
          kind: 'End',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [],
          failurePolicy: {},
          config: {}
        }
      ],
      controlEdges: [
        { from: { nodeId: 'start', port: 'success' }, to: { nodeId: 'detect', port: 'control' } },
        { from: { nodeId: 'detect', port: 'refund' }, to: { nodeId: 'end', port: 'control' } },
        { from: { nodeId: 'detect', port: 'other' }, to: { nodeId: 'end', port: 'control' } }
      ],
      schemas: [
        { name: 'Request', schema: structuredClone(requestSchema) },
        { name: 'Response', schema: structuredClone(requestSchema) }
      ],
      limits: { maxNodeRuns: 100, maxWallTimeSeconds: 300 }
    },
    pluginBindings: [],
    stateContract: { slots: [] },
    triggerContract: {
      triggers: [{ id: 'manual', kind: 'manual', inputSchemaRef: '#/schemas/Request' }]
    },
    executionRequirements: {
      maxWallTimeSeconds: 300,
      maxNodeRuns: 100,
      networkPolicy: 'denied',
      sandbox: false
    },
    evaluationPolicy: { requiredSuites: ['safety'] },
    observabilityPolicy: { traceLevel: 'node', logRetentionDays: 30, metrics: [] },
    dependencyRequirements: []
  };
}

function validIntentDetectorConfig(): IntentDetectorConfig {
  return {
    modelDependencyId: 'model-primary',
    intents: [
      { name: 'refund', description: '客户要求退款', examples: ['我要退款', '请把钱退回来'] },
      { name: 'complaint', description: '客户投诉问题' }
    ],
    defaultPort: 'other'
  };
}

describe('workflow IntentDetector configuration contract', () => {
  it('accepts a valid detector and normalizes declaration order', () => {
    const spec = intentDetectorWorkflow(validIntentDetectorConfig());
    expect(parseWorkflowSpec(spec).graph.nodes.find(({ id }) => id === 'detect')).toMatchObject({
      kind: 'IntentDetector'
    });

    const canonical = JSON.parse(stableCanonicalWorkflowJSON(spec)) as WorkflowSpec;
    const detector = canonical.graph.nodes.find(({ id }) => id === 'detect');
    expect(detector).toMatchObject({
      kind: 'IntentDetector',
      config: {
        intentDetector: {
          modelDependencyId: 'model-primary',
          intents: [
            { name: 'complaint', examples: [] },
            { name: 'refund', examples: ['我要退款', '请把钱退回来'] }
          ],
          defaultPort: 'other'
        }
      }
    });

    const reordered = validIntentDetectorConfig();
    reordered.intents = [
      {
        name: 'refund',
        description: '客户要求退款',
        examples: ['请把钱退回来', '我要退款']
      },
      { name: 'complaint', description: '客户投诉问题' }
    ];
    expect(stableCanonicalWorkflowJSON(intentDetectorWorkflow(reordered))).toBe(
      stableCanonicalWorkflowJSON(intentDetectorWorkflow(validIntentDetectorConfig()))
    );
  });

  it('rejects unknown configuration keys', () => {
    const spec = intentDetectorWorkflow(validIntentDetectorConfig()) as unknown as {
      graph: { nodes: Array<Record<string, unknown>> };
    };
    const detector = spec.graph.nodes.find((node) => node.kind === 'IntentDetector')!;
    (detector.config as Record<string, unknown>).intentDetector = {
      ...validIntentDetectorConfig(),
      confidenceThreshold: 0.8
    };
    expect(() => parseWorkflowSpec(spec)).toThrow(/confidenceThreshold/);
  });

  it('rejects invalid intent declarations', () => {
    const cases: Array<[string, (config: IntentDetectorConfig) => void, RegExp]> = [
      [
        'missing model dependency',
        (config) => void (config.modelDependencyId = ''),
        /modelDependencyId/
      ],
      ['no intents', (config) => void (config.intents = []), /at least one intent/],
      [
        'reserved error intent name',
        (config) => void (config.intents[0]!.name = 'error'),
        /error is a reserved/
      ],
      [
        'intent name equals defaultPort',
        (config) => void (config.intents[0]!.name = 'other'),
        /must not equal defaultPort/
      ],
      [
        'duplicate intent names',
        (config) => void config.intents.push({ name: 'refund' }),
        /must be unique/
      ],
      [
        'invalid intent identifier',
        (config) => void (config.intents[0]!.name = 'not valid'),
        /invalid normalized identifier/
      ],
      [
        'reserved error default port',
        (config) => void (config.defaultPort = 'error'),
        /error is a reserved/
      ],
      [
        'oversized description',
        (config) => void (config.intents[0]!.description = '智'.repeat(2001)),
        /at most 2000/
      ],
      [
        'too many examples',
        (config) =>
          void (config.intents[0]!.examples = Array.from(
            { length: 11 },
            (_, index) => `例${index}`
          )),
        /at most 10/
      ],
      [
        'oversized example',
        (config) => void (config.intents[0]!.examples = ['智'.repeat(501)]),
        /at most 500/
      ]
    ];
    for (const [name, edit, expected] of cases) {
      const config = validIntentDetectorConfig();
      edit(config);
      expect(() => parseWorkflowSpec(intentDetectorWorkflow(config)), name).toThrow(expected);
    }
  });

  it('accepts bounded descriptions and examples', () => {
    const config = validIntentDetectorConfig();
    config.intents[0]!.description = '智'.repeat(2000);
    config.intents[0]!.examples = Array.from({ length: 10 }, () => '智'.repeat(500));
    expect(
      parseWorkflowSpec(intentDetectorWorkflow(config)).graph.nodes.find(
        ({ id }) => id === 'detect'
      )
    ).toBeDefined();
  });
});

function valueOperationWorkflow(configs: {
  text: TextOperationConfig;
  json: JsonOperationConfig;
}): WorkflowSpec {
  const stringSchema: ValueSchema = {
    type: 'string',
    properties: [],
    required: [],
    enum: []
  };
  return {
    apiVersion: WORKFLOW_API_VERSION,
    kind: WORKFLOW_KIND,
    metadata: {
      key: 'value-operation-coverage',
      name: '值处理覆盖',
      description: 'shared schema coverage',
      tags: []
    },
    interface: {
      inputSchemaRef: '#/schemas/Request',
      outputSchemaRef: '#/schemas/Response'
    },
    graph: {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      entryNodeId: 'start',
      nodes: [
        {
          id: 'start',
          kind: 'Start',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [],
          failurePolicy: {},
          config: {}
        },
        {
          id: 'normalize',
          kind: 'Text',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [{ name: 'result', schemaRef: '#/schemas/Text' }],
          failurePolicy: {},
          config: { text: configs.text }
        },
        {
          id: 'encode',
          kind: 'Json',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [{ name: 'result', schemaRef: '#/schemas/Text' }],
          failurePolicy: {},
          config: { json: configs.json }
        },
        {
          id: 'end',
          kind: 'End',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [],
          failurePolicy: {},
          config: {}
        }
      ],
      controlEdges: [
        {
          from: { nodeId: 'start', port: 'success' },
          to: { nodeId: 'normalize', port: 'control' }
        },
        {
          from: { nodeId: 'normalize', port: 'success' },
          to: { nodeId: 'encode', port: 'control' }
        },
        { from: { nodeId: 'encode', port: 'success' }, to: { nodeId: 'end', port: 'control' } }
      ],
      schemas: [
        { name: 'Request', schema: structuredClone(stringSchema) },
        { name: 'Response', schema: structuredClone(stringSchema) },
        { name: 'Text', schema: structuredClone(stringSchema) }
      ],
      limits: { maxNodeRuns: 100, maxWallTimeSeconds: 300 }
    },
    pluginBindings: [],
    stateContract: { slots: [] },
    triggerContract: {
      triggers: [{ id: 'manual', kind: 'manual', inputSchemaRef: '#/schemas/Request' }]
    },
    executionRequirements: {
      maxWallTimeSeconds: 300,
      maxNodeRuns: 100,
      networkPolicy: 'denied',
      sandbox: false
    },
    evaluationPolicy: { requiredSuites: ['safety'] },
    observabilityPolicy: { traceLevel: 'node', logRetentionDays: 30, metrics: [] },
    dependencyRequirements: []
  };
}

function inputExpression(): TextOperationConfig['input'] {
  return { kind: 'literal', literal: { value: { kind: 'string', string: 'ticket-42' } } };
}

describe('workflow Text/Json operation configuration contract', () => {
  it('accepts Unicode schema property names and required references', () => {
    const schema: ValueSchema = {
      type: 'object',
      enum: [],
      properties: [
        {
          name: '姓名',
          schema: { type: 'string', enum: [], properties: [], required: [] }
        }
      ],
      required: ['姓名']
    };
    expect(parseValueSchema(schema)).toEqual(schema);
  });

  function validConfigs(): { text: TextOperationConfig; json: JsonOperationConfig } {
    return {
      text: { input: inputExpression(), op: 'regexExtract', pattern: 'ticket-(\\d+)', flags: '' },
      json: { input: inputExpression(), op: 'stringify' }
    };
  }

  it('accepts valid operations with closed argument sets', () => {
    const configs = validConfigs();
    expect(
      parseWorkflowSpec(valueOperationWorkflow(configs)).graph.nodes.find(
        ({ id }) => id === 'normalize'
      )
    ).toMatchObject({ kind: 'Text' });

    const canonical = JSON.parse(
      stableCanonicalWorkflowJSON(valueOperationWorkflow(configs))
    ) as WorkflowSpec;
    const textNode = canonical.graph.nodes.find(({ id }) => id === 'normalize');
    expect(textNode).toMatchObject({
      kind: 'Text',
      config: {
        text: {
          op: 'regexExtract',
          pattern: 'ticket-(\\d+)'
        }
      }
    });
    // Empty-string arguments stay absent from canonical bytes so trimming or
    // reordering a draft never changes the digest.
    expect(
      (textNode as unknown as { config: { text: Record<string, unknown> } }).config.text
    ).not.toHaveProperty('flags');
    expect(
      (textNode as unknown as { config: { text: Record<string, unknown> } }).config.text
    ).not.toHaveProperty('separator');
  });

  it('rejects unknown configuration keys', () => {
    const spec = valueOperationWorkflow(validConfigs()) as unknown as {
      graph: { nodes: Array<Record<string, unknown>> };
    };
    const textNode = spec.graph.nodes.find((node) => node.kind === 'Text')!;
    (textNode.config as Record<string, unknown>).text = {
      ...validConfigs().text,
      encoding: 'base64'
    };
    expect(() => parseWorkflowSpec(spec)).toThrow(/encoding/);
  });

  it('rejects invalid Text operations and argument ownership', () => {
    const cases: Array<[string, (config: TextOperationConfig) => void, RegExp]> = [
      [
        'unknown operation',
        (config) => void (config.op = 'base64' as TextOperationConfig['op']),
        /text\/op/
      ],
      [
        'separator outside split/join',
        (config) => void (config.separator = ','),
        /only applies to split or join/
      ],
      [
        'oversized separator',
        (config) => {
          config.op = 'split';
          config.separator = '，'.repeat(65);
        },
        /at most 64 characters/
      ],
      [
        'replace arguments outside replace',
        (config) => void (config.oldValue = '-'),
        /oldValue and newValue only apply/
      ],
      [
        'oversized old value',
        (config) => {
          config.op = 'replace';
          config.oldValue = '智'.repeat(513);
          config.newValue = '+';
        },
        /at most 512 characters/
      ],
      [
        'pattern outside regexExtract',
        (config) => {
          config.op = 'upper';
          config.pattern = '\\d+';
        },
        /pattern and flags only apply/
      ],
      [
        'oversized pattern',
        (config) => void (config.pattern = '智'.repeat(257)),
        /at most 256 characters/
      ],
      [
        'invalid pattern',
        (config) => void (config.pattern = '('),
        /not a valid regular expression/
      ],
      [
        'lookahead outside the common subset',
        (config) => void (config.pattern = 'a(?=b)'),
        /lookahead is outside/
      ],
      [
        'lookbehind outside the common subset',
        (config) => void (config.pattern = '(?<=a)b'),
        /lookbehind is outside/
      ],
      [
        'backreference outside the common subset',
        (config) => void (config.pattern = '(a)\\1'),
        /backreferences are outside/
      ],
      [
        'named group outside the common subset',
        (config) => void (config.pattern = '(?P<name>a)'),
        /named groups are outside/
      ],
      ['unsupported flags', (config) => void (config.flags = 'g'), /unsupported value g/]
    ];
    for (const [name, edit, expected] of cases) {
      const configs = validConfigs();
      edit(configs.text);
      expect(() => parseWorkflowSpec(valueOperationWorkflow(configs)), name).toThrow(expected);
    }
  });

  it('accepts replace drafts that omit optional newValue', () => {
    const configs = validConfigs();
    configs.text = {
      input: inputExpression(),
      op: 'replace',
      oldValue: '苹果'
    };
    expect(() => parseWorkflowSpec(valueOperationWorkflow(configs))).not.toThrow();
  });

  it('keeps parse and stringify schema ownership exclusive', () => {
    const parseSchema: ValueSchema = {
      type: 'object',
      properties: [
        { name: 'answer', schema: { type: 'string', properties: [], required: [], enum: [] } }
      ],
      required: ['answer'],
      enum: []
    };
    const configs = validConfigs();
    configs.json = { input: inputExpression(), op: 'parse', schema: parseSchema };
    expect(
      parseWorkflowSpec(valueOperationWorkflow(configs)).graph.nodes.find(
        ({ id }) => id === 'encode'
      )
    ).toBeDefined();

    const cases: Array<[string, JsonOperationConfig, RegExp]> = [
      [
        'unknown operation',
        { input: inputExpression(), op: 'pretty' as JsonOperationConfig['op'] },
        /json\/op/
      ],
      ['parse without schema', { input: inputExpression(), op: 'parse' }, /json\/schema/],
      [
        'stringify with schema',
        { input: inputExpression(), op: 'stringify', schema: parseSchema },
        /only applies to parse/
      ],
      [
        'parse with an invalid schema',
        {
          input: inputExpression(),
          op: 'parse',
          schema: { ...parseSchema, type: 'tuple' as ValueSchema['type'] }
        },
        /schema\/type/
      ]
    ];
    for (const [name, json, expected] of cases) {
      const edited = validConfigs();
      edited.json = json;
      expect(() => parseWorkflowSpec(valueOperationWorkflow(edited)), name).toThrow(expected);
    }
  });
});

function messageReplyWorkflow(): WorkflowSpec {
  const stringSchema: ValueSchema = {
    type: 'string',
    properties: [],
    required: [],
    enum: []
  };
  return {
    apiVersion: WORKFLOW_API_VERSION,
    kind: WORKFLOW_KIND,
    metadata: {
      key: 'message-reply-coverage',
      name: '回复消息覆盖',
      description: 'shared schema coverage',
      tags: []
    },
    interface: {
      inputSchemaRef: '#/schemas/Request',
      outputSchemaRef: '#/schemas/Response'
    },
    graph: {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      entryNodeId: 'start',
      nodes: [
        {
          id: 'start',
          kind: 'Start',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [],
          failurePolicy: {},
          config: {}
        },
        {
          id: 'reply',
          kind: 'MessageReply',
          kindVersion: NODE_KIND_VERSION,
          inputs: [
            {
              name: 'content',
              schemaRef: '#/schemas/Text',
              expression: {
                kind: 'literal',
                literal: { value: { kind: 'string', string: '已收到，正在处理' } }
              }
            }
          ],
          outputs: [{ name: 'content', schemaRef: '#/schemas/Text' }],
          failurePolicy: {},
          config: {}
        },
        {
          id: 'end',
          kind: 'End',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [],
          failurePolicy: {},
          config: {}
        }
      ],
      controlEdges: [
        { from: { nodeId: 'start', port: 'success' }, to: { nodeId: 'reply', port: 'control' } },
        { from: { nodeId: 'reply', port: 'success' }, to: { nodeId: 'end', port: 'control' } }
      ],
      schemas: [
        { name: 'Request', schema: structuredClone(stringSchema) },
        { name: 'Response', schema: structuredClone(stringSchema) },
        { name: 'Text', schema: structuredClone(stringSchema) }
      ],
      limits: { maxNodeRuns: 100, maxWallTimeSeconds: 300 }
    },
    pluginBindings: [],
    stateContract: { slots: [] },
    triggerContract: {
      triggers: [{ id: 'conversation', kind: 'conversation', inputSchemaRef: '#/schemas/Request' }]
    },
    executionRequirements: {
      maxWallTimeSeconds: 300,
      maxNodeRuns: 100,
      networkPolicy: 'denied',
      sandbox: false
    },
    evaluationPolicy: { requiredSuites: ['safety'] },
    observabilityPolicy: { traceLevel: 'node', logRetentionDays: 30, metrics: [] },
    dependencyRequirements: []
  };
}

describe('workflow MessageReply configuration contract', () => {
  it('accepts the kindless node with the fixed content binding', () => {
    const parsed = parseWorkflowSpec(messageReplyWorkflow());
    const reply = parsed.graph.nodes.find(({ id }) => id === 'reply');
    expect(reply).toMatchObject({
      kind: 'MessageReply',
      inputs: [{ name: 'content', schemaRef: '#/schemas/Text' }],
      outputs: [{ name: 'content', schemaRef: '#/schemas/Text' }],
      config: {}
    });

    const canonical = JSON.parse(
      stableCanonicalWorkflowJSON(messageReplyWorkflow())
    ) as WorkflowSpec;
    expect(canonical.graph.nodes.find(({ id }) => id === 'reply')).toMatchObject({
      kind: 'MessageReply',
      config: {}
    });
  });

  it('rejects any configuration key on the kindless reply node', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['reply-scoped payload', { prompt: { template: '回复' } }],
      ['foreign payload', { text: { op: 'trim' } }]
    ];
    for (const [name, config] of cases) {
      const spec = messageReplyWorkflow() as unknown as {
        graph: { nodes: Array<Record<string, unknown>> };
      };
      const reply = spec.graph.nodes.find((node) => node.kind === 'MessageReply')!;
      reply.config = config;
      expect(() => parseWorkflowSpec(spec), name).toThrow(
        /configuration does not match node kind MessageReply/
      );
    }
  });
});

describe('workflow FailurePolicy defaultValue contract', () => {
  function defaultedWorkflow(
    defaults: FailureDefault[] | undefined,
    mode: FailureMode = 'defaultValue'
  ): WorkflowSpec {
    const spec = intentDetectorWorkflow(validIntentDetectorConfig());
    const detector = spec.graph.nodes.find(({ id }) => id === 'detect')!;
    detector.failurePolicy = { mode, maxAttempts: 2, defaults };
    return spec;
  }

  const fullCoverage: FailureDefault[] = [
    { output: 'intent', value: { kind: 'string', string: 'other' } },
    { output: 'text', value: { kind: 'null' } }
  ];

  it('accepts one default per declared output and normalizes declaration order', () => {
    const parsed = parseWorkflowSpec(defaultedWorkflow(fullCoverage));
    expect(parsed.graph.nodes.find(({ id }) => id === 'detect')!.failurePolicy.defaults).toEqual(
      [...fullCoverage].sort((left, right) => (left.output < right.output ? -1 : 1))
    );
    expect(stableCanonicalWorkflowJSON(defaultedWorkflow([...fullCoverage].reverse()))).toBe(
      stableCanonicalWorkflowJSON(defaultedWorkflow(fullCoverage))
    );
  });

  it('drops an empty defaults array so canonical bytes match pre-extension drafts', () => {
    const withEmpty = defaultedWorkflow([], 'fail');
    const without = defaultedWorkflow(undefined, 'fail');
    expect(stableCanonicalWorkflowJSON(withEmpty)).toBe(stableCanonicalWorkflowJSON(without));
  });

  it('rejects invalid default declarations', () => {
    const cases: Array<[string, FailureDefault[] | undefined, FailureMode, RegExp]> = [
      [
        'defaults without defaultValue mode',
        fullCoverage,
        'fail',
        /require the defaultValue failure mode/
      ],
      ['empty defaults under defaultValue', [], 'defaultValue', /one default per declared output/],
      [
        'missing declared output coverage',
        [{ output: 'intent', value: { kind: 'null' } }],
        'defaultValue',
        /must cover every declared output/
      ],
      [
        'default referencing undeclared output',
        [...fullCoverage, { output: 'confidence', value: { kind: 'number', number: '0.5' } }],
        'defaultValue',
        /only reference declared outputs/
      ],
      [
        'duplicate default outputs',
        [
          { output: 'intent', value: { kind: 'null' } },
          { output: 'intent', value: { kind: 'string', string: 'other' } },
          { output: 'text', value: { kind: 'null' } }
        ],
        'defaultValue',
        /must be unique/
      ],
      [
        'non-canonical scalar payload',
        [
          { output: 'intent', value: { kind: 'number', number: '0.50' } },
          { output: 'text', value: { kind: 'null' } }
        ],
        'defaultValue',
        /non-canonical decimal/
      ]
    ];
    for (const [name, defaults, mode, expected] of cases) {
      expect(() => parseWorkflowSpec(defaultedWorkflow(defaults, mode)), name).toThrow(expected);
    }
  });

  it('keeps Agent graphs on fail-only failure routes', () => {
    for (const mode of ['errorPort', 'defaultValue'] as const) {
      const spec = cloneCanonical() as unknown as {
        graph: { nodes: Array<{ failurePolicy: Record<string, unknown> }> };
      };
      spec.graph.nodes[0]!.failurePolicy.mode = mode;
      expect(() => parseAgentSpec(spec)).toThrow(/do not expose Workflow failure routes/);
    }
  });
});

describe('workflow Loop aggregation mode contract', () => {
  function loopAggregationWorkflow(
    mode: (typeof LOOP_AGGREGATION_MODES)[number],
    separator?: string
  ): WorkflowSpec {
    const textSchema: ValueSchema = { type: 'string', properties: [], required: [], enum: [] };
    const base = intentDetectorWorkflow(validIntentDetectorConfig());
    return {
      ...base,
      metadata: { ...base.metadata, key: 'loop-aggregation-coverage', name: '循环聚合覆盖' },
      graph: {
        ...base.graph,
        nodes: [
          {
            id: 'start',
            kind: 'Start',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [],
            failurePolicy: {},
            config: {}
          },
          {
            id: 'each',
            kind: 'Loop',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [{ name: 'results', schemaRef: '#/schemas/Response' }],
            failurePolicy: {},
            config: {
              loop: {
                collection: {
                  kind: 'array',
                  array: {
                    items: ['first', 'second'].map((item) => ({
                      kind: 'literal' as const,
                      literal: { value: { kind: 'string' as const, string: item } }
                    }))
                  }
                },
                itemName: 'item',
                itemKey: { kind: 'ref', ref: { reference: 'item' } },
                maxIterations: 4,
                maxConcurrency: 2,
                aggregations: [
                  {
                    outputName: 'results',
                    mode,
                    sourceReference: 'work.result',
                    ...(separator !== undefined ? { separator } : {})
                  }
                ]
              }
            }
          },
          {
            id: 'work',
            kind: 'Transform',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [{ name: 'result', schemaRef: '#/schemas/Response' }],
            failurePolicy: {},
            config: {
              transform: {
                expression: {
                  kind: 'literal',
                  literal: { value: { kind: 'string', string: 'processed' } }
                }
              }
            }
          },
          {
            id: 'end',
            kind: 'End',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [],
            failurePolicy: {},
            config: {}
          }
        ],
        controlEdges: [
          { from: { nodeId: 'start', port: 'success' }, to: { nodeId: 'each', port: 'control' } },
          { from: { nodeId: 'each', port: 'body' }, to: { nodeId: 'work', port: 'control' } },
          { from: { nodeId: 'work', port: 'success' }, to: { nodeId: 'each', port: 'continue' } },
          { from: { nodeId: 'each', port: 'done' }, to: { nodeId: 'end', port: 'control' } }
        ],
        schemas: [{ name: 'Response', schema: textSchema }]
      }
    };
  }

  const loopAggregationOf = (spec: WorkflowSpec) => {
    const loop = spec.graph.nodes.find(
      (node): node is Extract<WorkflowNodeSpec, { kind: 'Loop' }> => node.kind === 'Loop'
    );
    if (!loop) throw new Error('fixture requires a Loop node');
    return loop.config.loop.aggregations[0];
  };

  it('accepts every declared mode and joins verbatim whitespace separators', () => {
    for (const mode of LOOP_AGGREGATION_MODES) {
      expect(parseWorkflowSpec(loopAggregationWorkflow(mode))).toBeDefined();
    }
    // A newline is the common join separator and must survive verbatim —
    // the executor joins with the authored bytes rather than a trimmed copy.
    const joined = parseWorkflowSpec(loopAggregationWorkflow('join', '\n'));
    expect(loopAggregationOf(joined)?.separator).toBe('\n');
  });

  it('rejects separators outside join mode and oversized separators', () => {
    expect(() => parseWorkflowSpec(loopAggregationWorkflow('collect', ','))).toThrow(
      /only applies to join aggregation/
    );
    expect(() => parseWorkflowSpec(loopAggregationWorkflow('last', '\n'))).toThrow(
      /only applies to join aggregation/
    );
    expect(() => parseWorkflowSpec(loopAggregationWorkflow('join', '，'.repeat(65)))).toThrow(
      /at most 64 characters/
    );
    expect(parseWorkflowSpec(loopAggregationWorkflow('join', '，'.repeat(64)))).toBeDefined();
  });

  it('preserves the join separator through canonicalization', () => {
    const canonical = JSON.parse(
      stableCanonicalWorkflowJSON(loopAggregationWorkflow('join', '\n'))
    ) as WorkflowSpec;
    expect(loopAggregationOf(canonical)).toMatchObject({ mode: 'join', separator: '\n' });
  });
});

describe('workflow Batch configuration contract', () => {
  type BatchConfiguration = Extract<WorkflowNodeSpec, { kind: 'Batch' }>['config']['batch'];

  function batchWorkflow(config: BatchConfiguration): WorkflowSpec {
    const textSchema: ValueSchema = { type: 'string', properties: [], required: [], enum: [] };
    const base = intentDetectorWorkflow(validIntentDetectorConfig());
    return {
      ...base,
      metadata: { ...base.metadata, key: 'batch-coverage', name: '批量处理覆盖' },
      graph: {
        ...base.graph,
        nodes: [
          {
            id: 'start',
            kind: 'Start',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [],
            failurePolicy: {},
            config: {}
          },
          {
            id: 'chunks',
            kind: 'Batch',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: config.aggregations.map(({ outputName }) => ({
              name: outputName,
              schemaRef: '#/schemas/Response'
            })),
            failurePolicy: {},
            config: { batch: config }
          },
          {
            id: 'work',
            kind: 'Transform',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [{ name: 'result', schemaRef: '#/schemas/Response' }],
            failurePolicy: {},
            config: {
              transform: {
                expression: {
                  kind: 'literal',
                  literal: { value: { kind: 'string', string: 'processed' } }
                }
              }
            }
          },
          {
            id: 'end',
            kind: 'End',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [],
            failurePolicy: {},
            config: {}
          }
        ],
        controlEdges: [
          { from: { nodeId: 'start', port: 'success' }, to: { nodeId: 'chunks', port: 'control' } },
          { from: { nodeId: 'chunks', port: 'body' }, to: { nodeId: 'work', port: 'control' } },
          { from: { nodeId: 'work', port: 'success' }, to: { nodeId: 'chunks', port: 'continue' } },
          { from: { nodeId: 'chunks', port: 'done' }, to: { nodeId: 'end', port: 'control' } }
        ],
        schemas: [{ name: 'Response', schema: textSchema }]
      }
    };
  }

  function validBatchConfig(): BatchConfiguration {
    return {
      collection: {
        kind: 'array',
        array: {
          items: ['first', 'second', 'third'].map((item) => ({
            kind: 'literal' as const,
            literal: { value: { kind: 'string' as const, string: item } }
          }))
        }
      },
      itemName: 'items',
      batchSize: 2,
      maxBatches: 50,
      aggregations: [{ outputName: 'chunks', mode: 'concat', sourceReference: 'work.result' }]
    };
  }

  it('accepts every declared aggregation mode on the chunked body', () => {
    for (const mode of LOOP_AGGREGATION_MODES) {
      const config = validBatchConfig();
      config.aggregations = [{ outputName: 'chunks', mode, sourceReference: 'work.result' }];
      expect(parseWorkflowSpec(batchWorkflow(config))).toBeDefined();
    }
  });

  it('rejects reserved locals and chunk bounds outside the governed window', () => {
    const indexName = validBatchConfig();
    indexName.itemName = 'index';
    expect(() => parseWorkflowSpec(batchWorkflow(indexName))).toThrow(
      /index is a reserved loop local/
    );
    for (const batchSize of [0, 65]) {
      const config = validBatchConfig();
      config.batchSize = batchSize;
      expect(() => parseWorkflowSpec(batchWorkflow(config))).toThrow(
        /expected a safe integer between 1 and 64/
      );
    }
    const unbounded = validBatchConfig();
    unbounded.maxBatches = 0;
    expect(() => parseWorkflowSpec(batchWorkflow(unbounded))).not.toThrow();
  });

  it('keeps separator ownership on join and rejects unknown configuration keys', () => {
    const separated = validBatchConfig();
    separated.aggregations = [
      { outputName: 'chunks', mode: 'concat', sourceReference: 'work.result', separator: ',' }
    ];
    expect(() => parseWorkflowSpec(batchWorkflow(separated))).toThrow(
      /only applies to join aggregation/
    );
    const unknown = batchWorkflow(validBatchConfig()) as unknown as {
      graph: { nodes: Array<Record<string, unknown>> };
    };
    unknown.graph.nodes[1]!.config = { batch: { ...validBatchConfig(), concurrency: 4 } };
    expect(() => parseWorkflowSpec(unknown as unknown as WorkflowSpec)).toThrow(
      /unknown property concurrency/
    );
  });

  it('normalizes the collection expression and sorts aggregations by output name', () => {
    const config = validBatchConfig();
    config.aggregations = [
      { outputName: 'merged', mode: 'last', sourceReference: 'work.result' },
      { outputName: 'chunks', mode: 'concat', sourceReference: 'work.result' }
    ];
    const canonical = JSON.parse(
      stableCanonicalWorkflowJSON(batchWorkflow(config))
    ) as WorkflowSpec;
    const batch = canonical.graph.nodes.find(
      (node): node is Extract<WorkflowNodeSpec, { kind: 'Batch' }> => node.kind === 'Batch'
    );
    expect(batch?.config.batch.aggregations.map(({ outputName }) => outputName)).toEqual([
      'chunks',
      'merged'
    ]);
  });
});

describe('workflow Question configuration contract', () => {
  type QuestionConfiguration = Extract<
    WorkflowNodeSpec,
    { kind: 'Question' }
  >['config']['question'];

  function questionWorkflow(config: QuestionConfiguration): WorkflowSpec {
    const stringSchema: ValueSchema = {
      type: 'string',
      properties: [],
      required: [],
      enum: []
    };
    const base = intentDetectorWorkflow(validIntentDetectorConfig());
    return {
      ...base,
      metadata: { ...base.metadata, key: 'question-coverage', name: '人机问答覆盖' },
      graph: {
        ...base.graph,
        nodes: [
          {
            id: 'start',
            kind: 'Start',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [],
            failurePolicy: {},
            config: {}
          },
          {
            id: 'ask',
            kind: 'Question',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [],
            failurePolicy: {},
            config: { question: config }
          },
          {
            id: 'end',
            kind: 'End',
            kindVersion: NODE_KIND_VERSION,
            inputs: [],
            outputs: [],
            failurePolicy: {},
            config: {}
          }
        ],
        controlEdges: [
          { from: { nodeId: 'start', port: 'success' }, to: { nodeId: 'ask', port: 'control' } },
          { from: { nodeId: 'ask', port: 'success' }, to: { nodeId: 'end', port: 'control' } },
          { from: { nodeId: 'ask', port: 'timeout' }, to: { nodeId: 'end', port: 'control' } }
        ],
        schemas: [
          { name: 'Request', schema: structuredClone(stringSchema) },
          { name: 'Response', schema: structuredClone(stringSchema) }
        ]
      }
    };
  }

  function validQuestionConfig(): QuestionConfiguration {
    return {
      question: {
        kind: 'literal',
        literal: { value: { kind: 'string', string: '下一步怎么做？' } }
      },
      options: ['继续', '停止'],
      timeoutSeconds: 60
    };
  }

  it('accepts a free-text question and an option question', () => {
    expect(parseWorkflowSpec(questionWorkflow(validQuestionConfig()))).toBeDefined();
    const freeText = validQuestionConfig();
    freeText.options = [];
    expect(parseWorkflowSpec(questionWorkflow(freeText))).toBeDefined();
  });

  it('rejects a missing question expression and out-of-window timeouts', () => {
    const missing = validQuestionConfig();
    (missing as unknown as { question: unknown }).question = undefined;
    expect(() => parseWorkflowSpec(questionWorkflow(missing))).toThrow();
    for (const timeoutSeconds of [0, 86401]) {
      const config = validQuestionConfig();
      config.timeoutSeconds = timeoutSeconds;
      expect(() => parseWorkflowSpec(questionWorkflow(config))).toThrow(
        /expected a safe integer between 1 and 86400/
      );
    }
  });

  it('enforces the closed option list bounds', () => {
    for (const options of [
      ['继续', '   '],
      ['继续', '继续'],
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'],
      ['x'.repeat(201)]
    ]) {
      const config = validQuestionConfig();
      config.options = options;
      expect(() => parseWorkflowSpec(questionWorkflow(config))).toThrow();
    }
  });

  it('rejects unknown configuration keys', () => {
    const unknown = questionWorkflow(validQuestionConfig()) as unknown as {
      graph: { nodes: Array<Record<string, unknown>> };
    };
    unknown.graph.nodes[1]!.config = {
      question: { ...validQuestionConfig(), retries: 2 }
    };
    expect(() => parseWorkflowSpec(unknown as unknown as WorkflowSpec)).toThrow(
      /unknown property retries/
    );
  });

  it('normalizes the question expression and copies options verbatim', () => {
    const config = validQuestionConfig();
    const canonical = JSON.parse(
      stableCanonicalWorkflowJSON(questionWorkflow(config))
    ) as WorkflowSpec;
    const ask = canonical.graph.nodes.find(
      (node): node is Extract<WorkflowNodeSpec, { kind: 'Question' }> => node.kind === 'Question'
    );
    expect(ask?.config.question.options).toEqual(['继续', '停止']);
    expect(ask?.config.question.timeoutSeconds).toBe(60);
  });
});

function knowledgeRetrieveWorkflow(config: KnowledgeRetrieveConfig): WorkflowSpec {
  const stringSchema: ValueSchema = {
    type: 'string',
    properties: [],
    required: [],
    enum: []
  };
  return {
    apiVersion: WORKFLOW_API_VERSION,
    kind: WORKFLOW_KIND,
    metadata: {
      key: 'knowledge-retrieve-coverage',
      name: '知识检索覆盖',
      description: 'shared schema coverage',
      tags: []
    },
    interface: {
      inputSchemaRef: '#/schemas/Request',
      outputSchemaRef: '#/schemas/Response'
    },
    graph: {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      entryNodeId: 'start',
      nodes: [
        {
          id: 'start',
          kind: 'Start',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [],
          failurePolicy: {},
          config: {}
        },
        {
          id: 'retrieve',
          kind: 'KnowledgeRetrieve',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [{ name: 'result', schemaRef: '#/schemas/Text' }],
          failurePolicy: {},
          config: { knowledgeRetrieve: config }
        },
        {
          id: 'end',
          kind: 'End',
          kindVersion: NODE_KIND_VERSION,
          inputs: [],
          outputs: [],
          failurePolicy: {},
          config: {}
        }
      ],
      controlEdges: [
        { from: { nodeId: 'start', port: 'success' }, to: { nodeId: 'retrieve', port: 'control' } },
        { from: { nodeId: 'retrieve', port: 'success' }, to: { nodeId: 'end', port: 'control' } }
      ],
      schemas: [
        { name: 'Request', schema: structuredClone(stringSchema) },
        { name: 'Response', schema: structuredClone(stringSchema) },
        { name: 'Text', schema: structuredClone(stringSchema) }
      ],
      limits: { maxNodeRuns: 100, maxWallTimeSeconds: 300 }
    },
    pluginBindings: [],
    stateContract: { slots: [] },
    triggerContract: {
      triggers: [{ id: 'manual', kind: 'manual', inputSchemaRef: '#/schemas/Request' }]
    },
    executionRequirements: {
      maxWallTimeSeconds: 300,
      maxNodeRuns: 100,
      networkPolicy: 'denied',
      sandbox: false
    },
    evaluationPolicy: { requiredSuites: ['safety'] },
    observabilityPolicy: { traceLevel: 'node', logRetentionDays: 30, metrics: [] },
    dependencyRequirements: []
  };
}

describe('workflow KnowledgeRetrieve configuration contract', () => {
  it('accepts an unresolved Cordis knowledge plugin binding', () => {
    expect(
      parseWorkflowSpec(
        knowledgeRetrieveWorkflow({
          pluginBindingId: 'knowledge-unresolved',
          operation: 'retrieve'
        })
      )
    ).toBeDefined();
  });

  it('keeps only the Cordis plugin contract in canonical bytes', () => {
    const canonical = JSON.parse(
      stableCanonicalWorkflowJSON(
        knowledgeRetrieveWorkflow({
          pluginBindingId: 'knowledge-unresolved',
          operation: 'retrieve'
        })
      )
    ) as WorkflowSpec;
    const node = canonical.graph.nodes.find(
      (candidate): candidate is Extract<WorkflowNodeSpec, { kind: 'KnowledgeRetrieve' }> =>
        candidate.kind === 'KnowledgeRetrieve'
    );
    expect(node?.config.knowledgeRetrieve).toEqual({
      pluginBindingId: 'knowledge-unresolved',
      operation: 'retrieve'
    });
  });
});
