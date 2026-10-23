import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_REQUEST_SCHEMA_REF,
  EMAIL_REQUEST_SCHEMA_REF,
  ENTERPRISE_ACTION_RESULT_SCHEMA_REF,
  MEMORY_APPEND_REQUEST_SCHEMA_REF,
  MEMORY_APPEND_STATE_SLOT_ID,
  MEMORY_RECALL_REQUEST_SCHEMA_REF,
  MEMORY_RECALL_RESULT_SCHEMA_REF,
  MEMORY_RECALL_STATE_SLOT_ID,
  MESSAGE_REQUEST_SCHEMA_REF,
  SPREADSHEET_REQUEST_SCHEMA_REF,
  TENANT_APPROVAL_POLICY_REF,
  WEBHOOK_REQUEST_SCHEMA_REF,
  createCatalogNode,
  createInitialAgentSpec,
  createInitialWorkflowSpec,
  createRunnableAgentSpec,
  ensureEmployeeCallableTrigger,
  ensureWorkflowRuntimeSchemas
} from './agentDraftFactory';
import {
  isConversationalTemplateGraph,
  matchConversationalTemplateGraph
} from './conversationalTemplate';

describe('createRunnableAgentSpec', () => {
  it('keeps network permission denied when enabling sandbox isolation', () => {
    const input = {
      key: 'sandbox-agent',
      name: '沙箱智能体',
      goal: '回答问题',
      sandbox: true,
      modelId: 'model',
      modelCatalogId: 'catalog',
      modelRevisionDigest: `sha256:${'a'.repeat(64)}`
    };
    for (const spec of [
      createInitialAgentSpec(input),
      createInitialWorkflowSpec(input),
      createRunnableAgentSpec(input)
    ]) {
      expect(spec.executionRequirements.sandbox).toBe(true);
      expect(spec.executionRequirements.networkPolicy).toBe('denied');
    }
  });
  it('emits the closed AgentStep conversational template and pins the model revision', () => {
    const digest = `sha256:${'a'.repeat(64)}`;
    const spec = createRunnableAgentSpec({
      key: 'support-agent',
      name: '支持智能体',
      goal: '准确回答支持问题',
      sandbox: false,
      modelId: 'sophnet/qwen3.5-flash',
      modelCatalogId: 'K8UcMDe4FpQW',
      modelRevisionDigest: digest
    });

    expect(spec.dependencyRequirements).toEqual([
      {
        id: 'K8UcMDe4FpQW',
        kind: 'model',
        revisionDigest: digest
      }
    ]);
    expect(spec.graph.nodes.map(({ id, kind }) => [id, kind])).toEqual([
      ['start', 'Start'],
      ['agent-step', 'AgentStep'],
      ['output', 'Output'],
      ['end', 'End']
    ]);
    expect(spec.graph.controlEdges).toEqual([
      {
        from: { nodeId: 'start', port: 'success' },
        to: { nodeId: 'agent-step', port: 'control' }
      },
      {
        from: { nodeId: 'agent-step', port: 'success' },
        to: { nodeId: 'output', port: 'control' }
      },
      {
        from: { nodeId: 'output', port: 'success' },
        to: { nodeId: 'end', port: 'control' }
      }
    ]);
    const modelNode = spec.graph.nodes.find(({ id }) => id === 'agent-step');
    expect(modelNode).toMatchObject({
      config: {
        agentStep: {
          modelDependencyId: 'K8UcMDe4FpQW',
          instructions: '准确回答支持问题'
        }
      }
    });
    expect(JSON.stringify(modelNode?.inputs[0]?.expression)).toContain(
      '"reference":"start.request.question"'
    );
    expect(new Set(spec.graph.schemas.map(({ name }) => name)).size).toBe(
      spec.graph.schemas.length
    );
    expect(isConversationalTemplateGraph(spec)).toBe(true);
    expect(matchConversationalTemplateGraph(spec)).toEqual({
      startId: 'start',
      agentStepId: 'agent-step',
      outputId: 'output',
      endId: 'end'
    });
  });
});

describe('createInitialAgentSpec', () => {
  it('repairs a legacy draft without changing a valid employee entry', () => {
    const spec = createInitialAgentSpec({
      key: 'legacy-agent',
      name: '历史智能体',
      goal: '继续支持员工调用',
      sandbox: false
    });
    const legacy = {
      ...spec,
      triggerContract: { ...spec.triggerContract, triggers: [] }
    };

    const repaired = ensureEmployeeCallableTrigger(legacy);

    expect(repaired.triggerContract.triggers).toEqual([
      {
        id: 'manual',
        kind: 'manual',
        inputSchemaRef: spec.interface.inputSchemaRef
      }
    ]);
    expect(ensureEmployeeCallableTrigger(repaired)).toBe(repaired);
  });

  it('keeps workflow creation metadata from the modal in the initial draft', () => {
    const spec = createInitialWorkflowSpec({
      key: 'expense-review',
      name: '报销审批流',
      goal: '校验单据并完成分级审批',
      tags: ['finance', 'approval'],
      sandbox: false
    });

    expect(spec.metadata).toEqual({
      key: 'expense-review',
      name: { zh: '报销审批流' },
      description: { zh: '校验单据并完成分级审批' },
      tags: ['finance', 'approval']
    });
    expect(spec.evaluationPolicy.requiredSuites).toEqual([]);
  });

  it('keeps the blank Start → End workflow runnable as a pass-through', () => {
    const spec = createInitialAgentSpec({
      key: 'blank-agent',
      name: '空白智能体',
      goal: '从空白流程开始',
      sandbox: false
    });
    const end = spec.graph.nodes.find(({ kind }) => kind === 'End');

    expect(end?.inputs).toEqual([
      {
        name: 'result',
        schemaRef: '#/schemas/Response',
        expression: {
          kind: 'object',
          object: {
            fields: [
              {
                name: 'answer',
                value: { kind: 'literal', literal: { value: { kind: 'string', string: '' } } }
              }
            ]
          }
        }
      }
    ]);
    expect(spec.graph.controlEdges).toEqual([
      {
        from: { nodeId: 'start', port: 'success' },
        to: { nodeId: 'end', port: 'control' }
      }
    ]);
    expect(spec.graph.schemas.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'Text',
        'ModelRequest',
        'ModelResponse',
        'ModelToolCalls',
        'MemoryRecallRequest',
        'MemoryRecallResult',
        'MemoryAppendRequest'
      ])
    );
    expect(spec.stateContract.slots).toEqual(
      expect.arrayContaining([
        {
          id: MEMORY_RECALL_STATE_SLOT_ID,
          schemaRef: MEMORY_RECALL_RESULT_SCHEMA_REF,
          persistence: 'session'
        },
        {
          id: MEMORY_APPEND_STATE_SLOT_ID,
          schemaRef: MEMORY_APPEND_REQUEST_SCHEMA_REF,
          persistence: 'session'
        }
      ])
    );
    expect(
      spec.graph.schemas
        .find(({ name }) => name === 'ModelResponse')
        ?.schema.properties.find(({ name }) => name === 'tool_calls')
    ).toMatchObject({
      schema: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'name', 'arguments']
        }
      }
    });
  });

  it('upgrades the legacy text-only model response schema without touching other schemas', () => {
    const spec = createInitialWorkflowSpec({
      key: 'legacy-model-schema',
      name: '旧模型结构',
      goal: '兼容已有工作流',
      sandbox: false
    });
    const legacy = spec.graph.schemas.find(({ name }) => name === 'ModelResponse')!;
    legacy.schema.properties = legacy.schema.properties.filter(({ name }) => name === 'text');

    const upgraded = ensureWorkflowRuntimeSchemas(spec);

    expect(
      upgraded.graph.schemas
        .find(({ name }) => name === 'ModelResponse')
        ?.schema.properties.map(({ name }) => name)
    ).toEqual(['text', 'tool_calls']);
  });

  it('replaces the legacy no-answer placeholder with the only model response', () => {
    const spec = createInitialWorkflowSpec({
      key: 'legacy-model-answer',
      name: '旧模型回答绑定',
      goal: '模型结果应直接返回到调试对话',
      sandbox: false
    });
    const start = spec.graph.nodes.find(({ kind }) => kind === 'Start')!;
    const end = spec.graph.nodes.find(({ kind }) => kind === 'End')!;
    const model = createCatalogNode('ModelCall', 'model-call');
    end.inputs = [
      {
        name: 'result',
        schemaRef: '#/schemas/Response',
        expression: {
          kind: 'object',
          object: {
            fields: [
              {
                name: 'answer',
                value: {
                  kind: 'literal',
                  literal: {
                    value: { kind: 'string', string: '工作流尚未配置回答节点。' }
                  }
                }
              }
            ]
          }
        }
      }
    ];
    spec.graph.nodes = [start, model, end];
    spec.graph.controlEdges = [
      {
        from: { nodeId: start.id, port: 'success' },
        to: { nodeId: model.id, port: 'control' }
      },
      {
        from: { nodeId: model.id, port: 'success' },
        to: { nodeId: end.id, port: 'control' }
      }
    ];

    const upgraded = ensureWorkflowRuntimeSchemas(spec);

    expect(upgraded.graph.nodes.find(({ id }) => id === end.id)?.inputs[0]?.expression).toEqual({
      kind: 'object',
      object: {
        fields: [
          {
            name: 'answer',
            value: { kind: 'ref', ref: { reference: `${model.id}.response.text` } }
          }
        ]
      }
    });
  });

  it('repairs a legacy End node with no output binding when the incoming model has one answer', () => {
    const spec = createInitialWorkflowSpec({
      key: 'legacy-empty-end',
      name: '空结束节点',
      goal: '兼容缺少输出绑定的历史工作流',
      sandbox: false
    });
    const start = spec.graph.nodes.find(({ kind }) => kind === 'Start')!;
    const end = spec.graph.nodes.find(({ kind }) => kind === 'End')!;
    const model = createCatalogNode('ModelCall', 'model-call');
    end.inputs = [];
    spec.graph.nodes = [start, model, end];
    spec.graph.controlEdges = [
      {
        from: { nodeId: start.id, port: 'success' },
        to: { nodeId: model.id, port: 'control' }
      },
      {
        from: { nodeId: model.id, port: 'success' },
        to: { nodeId: end.id, port: 'control' }
      }
    ];

    const upgraded = ensureWorkflowRuntimeSchemas(spec);

    expect(upgraded.graph.nodes.find(({ id }) => id === end.id)?.inputs).toEqual([
      {
        name: 'result',
        schemaRef: '#/schemas/Response',
        expression: {
          kind: 'object',
          object: {
            fields: [
              {
                name: 'answer',
                value: { kind: 'ref', ref: { reference: `${model.id}.response.text` } }
              }
            ]
          }
        }
      }
    ]);
  });

  it('migrates legacy state-shaped memory nodes to executable session-memory contracts', () => {
    const spec = createInitialWorkflowSpec({
      key: 'legacy-memory-contract',
      name: '旧记忆契约',
      goal: '兼容已有工作流',
      sandbox: false
    });
    spec.graph.schemas = spec.graph.schemas.filter(({ name }) => !name.startsWith('Memory'));
    spec.stateContract.slots = [];
    const memoryRead = createCatalogNode('MemoryRead', 'memory-read');
    if (memoryRead.kind !== 'MemoryRead' || !memoryRead.config.memoryRead) {
      throw new Error('memory-read fixture must use MemoryRead configuration');
    }
    memoryRead.inputs = [];
    memoryRead.outputs = [{ name: 'value', schemaRef: '#/schemas/Response' }];
    memoryRead.config.memoryRead.stateSlotId = 'state-unresolved';
    spec.graph.nodes.push(memoryRead);

    const upgraded = ensureWorkflowRuntimeSchemas(spec);
    const node = upgraded.graph.nodes.find(({ id }) => id === memoryRead.id);

    expect(upgraded.graph.schemas.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['MemoryRecallRequest', 'MemoryRecallResult'])
    );
    expect(upgraded.stateContract.slots).toContainEqual({
      id: MEMORY_RECALL_STATE_SLOT_ID,
      schemaRef: MEMORY_RECALL_RESULT_SCHEMA_REF,
      persistence: 'session'
    });
    expect(node).toMatchObject({
      inputs: [{ name: 'request', schemaRef: MEMORY_RECALL_REQUEST_SCHEMA_REF }],
      outputs: [{ name: 'result', schemaRef: MEMORY_RECALL_RESULT_SCHEMA_REF }],
      config: { memoryRead: { stateSlotId: MEMORY_RECALL_STATE_SLOT_ID } }
    });
  });

  it('restores protected runtime schemas by semantic shape and adds Text for prompt nodes', () => {
    const spec = createInitialWorkflowSpec({
      key: 'runtime-schema-repair',
      name: '运行契约修复',
      goal: '修复被导入草稿改坏的平台契约',
      sandbox: false
    });
    const modelResponse = spec.graph.schemas.find(({ name }) => name === 'ModelResponse')!;
    modelResponse.schema = objectSchemaForTest();
    spec.graph.schemas = spec.graph.schemas.filter(({ name }) => name !== 'Text');
    spec.graph.nodes.push(
      createCatalogNode('Prompt', 'prompt'),
      createCatalogNode('ModelCall', 'model-call')
    );

    const upgraded = ensureWorkflowRuntimeSchemas(spec);

    expect(upgraded.graph.schemas.find(({ name }) => name === 'Text')?.schema).toMatchObject({
      type: 'string',
      properties: []
    });
    expect(
      upgraded.graph.schemas
        .find(({ name }) => name === 'ModelResponse')
        ?.schema.properties.map(({ name }) => name)
    ).toEqual(['text', 'tool_calls']);
  });

  it('migrates a safe legacy single-text ModelCall output and its downstream references', () => {
    const spec = createInitialWorkflowSpec({
      key: 'legacy-model-output',
      name: '旧模型输出',
      goal: '把历史单文本结构迁移到真实模型响应',
      sandbox: false
    });
    spec.graph.schemas.push({
      name: 'LegacyClassification',
      schema: {
        type: 'object',
        enum: [],
        properties: [
          {
            name: 'label',
            schema: {
              type: 'string',
              enum: [],
              properties: [],
              required: []
            }
          }
        ],
        required: ['label']
      }
    });
    const model = createCatalogNode('ModelCall', 'classify');
    model.outputs = [{ name: 'result', schemaRef: '#/schemas/LegacyClassification' }];
    const condition = createCatalogNode('Condition', 'route');
    if (condition.kind !== 'Condition') throw new Error('condition fixture must be Condition');
    condition.config.condition.branches[0]!.predicate = {
      kind: 'compare',
      compare: {
        operator: 'eq',
        left: {
          kind: 'select',
          select: {
            source: { kind: 'ref', ref: { reference: 'classify.result' } },
            path: ['label']
          }
        },
        right: {
          kind: 'literal',
          literal: { value: { kind: 'string', string: 'urgent' } }
        }
      }
    };
    const prompt = createCatalogNode('Prompt', 'summarize');
    if (prompt.kind !== 'Prompt') throw new Error('prompt fixture must be Prompt');
    prompt.config.prompt.template = '分类：{{ classify.result.label }}';
    spec.graph.nodes.push(model, condition, prompt);

    const upgraded = ensureWorkflowRuntimeSchemas(spec);
    const upgradedModel = upgraded.graph.nodes.find(({ id }) => id === model.id);
    const upgradedCondition = upgraded.graph.nodes.find(({ id }) => id === condition.id);
    const upgradedPrompt = upgraded.graph.nodes.find(({ id }) => id === prompt.id);

    expect(upgradedModel?.outputs).toEqual([
      { name: 'result', schemaRef: '#/schemas/ModelResponse' }
    ]);
    expect(upgradedCondition).toMatchObject({
      config: {
        condition: {
          branches: [
            {
              predicate: {
                kind: 'compare',
                compare: {
                  left: {
                    kind: 'ref',
                    ref: { reference: 'classify.result.text' }
                  }
                }
              }
            }
          ]
        }
      }
    });
    expect(upgradedPrompt).toMatchObject({
      config: {
        prompt: {
          template: '分类：{{ classify.result.text }}'
        }
      }
    });
  });
});

describe('createCatalogNode', () => {
  it('starts native control nodes without unsupported data outputs', () => {
    for (const kind of [
      'Condition',
      'Router',
      'Loop',
      'Parallel',
      'Join',
      'HumanApproval',
      'Wait',
      'Schedule',
      'EventReceive',
      'Checkpoint',
      'Compensate',
      'ToolLoop'
    ] as const) {
      expect(createCatalogNode(kind, kind.toLowerCase()).outputs).toEqual([]);
    }
  });

  it('creates typed pass-through and executable session-memory contracts', () => {
    const input = createCatalogNode('Input', 'input');
    const output = createCatalogNode('Output', 'output');
    const memoryRead = createCatalogNode('MemoryRead', 'memory-read');
    const memoryWrite = createCatalogNode('MemoryWrite', 'memory-write');
    const approval = createCatalogNode('HumanApproval', 'approval');

    expect(input.inputs[0]?.schemaRef).toBe(input.outputs[0]?.schemaRef);
    expect(output.inputs[0]?.schemaRef).toBe(output.outputs[0]?.schemaRef);
    expect(memoryRead).toMatchObject({
      inputs: [{ name: 'request', schemaRef: MEMORY_RECALL_REQUEST_SCHEMA_REF }],
      outputs: [{ name: 'result', schemaRef: MEMORY_RECALL_RESULT_SCHEMA_REF }],
      config: { memoryRead: { stateSlotId: MEMORY_RECALL_STATE_SLOT_ID } }
    });
    expect(memoryWrite).toMatchObject({
      inputs: [{ name: 'message', schemaRef: MEMORY_APPEND_REQUEST_SCHEMA_REF }],
      outputs: [],
      config: { memoryWrite: { stateSlotId: MEMORY_APPEND_STATE_SLOT_ID } }
    });
    expect(memoryRead.inputs[0]?.expression).toMatchObject({
      kind: 'object',
      object: {
        fields: [
          { name: 'query' },
          {
            name: 'top_k',
            value: {
              kind: 'literal',
              literal: { value: { kind: 'integer', integer: 5 } }
            }
          }
        ]
      }
    });
    expect(memoryWrite.outputs).toEqual([]);
    expect(approval.config).toMatchObject({
      humanApproval: {
        policyRef: TENANT_APPROVAL_POLICY_REF,
        approverUserIds: [],
        approvalMode: 'any'
      }
    });
  });

  it('creates a model node with a prompt binding and a typed model response', () => {
    const modelCall = createCatalogNode('ModelCall', 'model-call');

    expect(modelCall.inputs).toEqual([
      {
        name: 'prompt',
        schemaRef: '#/schemas/Text',
        expression: {
          kind: 'literal',
          literal: { value: { kind: 'string', string: '' } }
        }
      }
    ]);
    expect(modelCall.outputs).toEqual([
      {
        name: 'response',
        schemaRef: '#/schemas/ModelResponse'
      }
    ]);
  });

  it('creates enterprise action nodes with business-first setup contracts', () => {
    const cases = [
      ['WebhookCall', 'direct', 'request', WEBHOOK_REQUEST_SCHEMA_REF],
      ['SendEmail', 'connection', 'send-email', EMAIL_REQUEST_SCHEMA_REF],
      ['SendMessage', 'connection', 'send-message', MESSAGE_REQUEST_SCHEMA_REF],
      ['DocumentOperation', 'connection', 'create-document', DOCUMENT_REQUEST_SCHEMA_REF],
      ['SpreadsheetOperation', 'connection', 'append-rows', SPREADSHEET_REQUEST_SCHEMA_REF]
    ] as const;
    for (const [kind, setupMode, operation, requestSchemaRef] of cases) {
      expect(createCatalogNode(kind, kind.toLowerCase())).toMatchObject({
        kind,
        config: {
          enterpriseAction: {
            setupMode,
            operation
          }
        },
        inputs: [{ name: 'request', schemaRef: requestSchemaRef }],
        outputs: [{ name: 'result', schemaRef: ENTERPRISE_ACTION_RESULT_SCHEMA_REF }]
      });
    }
  });

  it('adds only the enterprise runtime schemas required by the selected node kinds', () => {
    const spec = createInitialWorkflowSpec({
      key: 'enterprise-runtime-schemas',
      name: '企业节点合同',
      goal: '验证企业节点输入输出',
      sandbox: false
    });
    spec.graph.nodes.push(
      createCatalogNode('SendEmail', 'send-email'),
      createCatalogNode('SpreadsheetOperation', 'spreadsheet')
    );

    const upgraded = ensureWorkflowRuntimeSchemas(spec);
    const schemaNames = upgraded.graph.schemas.map(({ name }) => name);

    expect(schemaNames).toEqual(
      expect.arrayContaining(['EmailRequest', 'SpreadsheetRequest', 'EnterpriseActionResult'])
    );
    expect(schemaNames).not.toContain('MessageRequest');
  });

  it('creates knowledge retrieval with a Cordis plugin binding and query input', () => {
    const knowledge = createCatalogNode('KnowledgeRetrieve', 'knowledge-retrieve');

    expect(knowledge.inputs).toEqual([
      {
        name: 'query',
        schemaRef: '#/schemas/Text',
        expression: { kind: 'literal', literal: { value: { kind: 'string', string: '' } } }
      }
    ]);
    expect(knowledge.config.knowledgeRetrieve).toEqual({
      pluginBindingId: 'knowledge-unresolved',
      operation: 'retrieve'
    });
    expect(knowledge.outputs).toEqual([
      {
        name: 'result',
        schemaRef: '#/schemas/Response'
      }
    ]);
  });

  it('creates an authorization probe with an allow baseline and fixed result contract', () => {
    const probe = createCatalogNode('AuthorizationProbe', 'authorization-probe');

    expect(probe).toMatchObject({
      kind: 'AuthorizationProbe',
      config: { authorizationProbe: { scenario: 'allow' } },
      inputs: [],
      outputs: [{ name: 'result', schemaRef: '#/schemas/Response' }]
    });
  });

  it('starts a tool loop with a typed upstream variable selector', () => {
    const toolLoop = createCatalogNode('ToolLoop', 'tool-loop');

    expect(toolLoop.config).toEqual({
      toolLoop: {
        maxTurns: 0,
        toolCalls: {
          kind: 'array',
          array: { items: [] }
        }
      }
    });
  });
});

function objectSchemaForTest() {
  return {
    type: 'object' as const,
    enum: [],
    properties: [],
    required: []
  };
}
