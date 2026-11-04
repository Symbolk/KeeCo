import { describe, expect, it } from 'vitest';
import { createCatalogNode, createInitialWorkflowSpec } from './agentDraftFactory';
import {
  bindWorkflowAgentDependency,
  bindWorkflowPluginDependency,
  reconcileWorkflowResourceReferences,
  setWorkflowExtensionInputSchema,
  bindWorkflowStructuredJoin,
  buildWorkflowPluginResources,
  bindWorkflowModelDependency,
  updateWorkflowDecisionBranches,
  updateWorkflowParallelBranches,
  workflowPluginOperationForResource,
  workflowPluginResourcesForOperation
} from './workflowResourceBinding';

const firstDigest = `sha256:${'1'.repeat(64)}`;
const secondDigest = `sha256:${'2'.repeat(64)}`;

describe('extension request contracts', () => {
  it('saves an explicit nested request schema without changing presets, grants or other nodes', () => {
    const spec = createInitialWorkflowSpec({
      key: 'extension-request',
      name: 'extension',
      goal: 'test',
      sandbox: false
    });
    const node = createCatalogNode('DocumentOperation', 'office');
    node.config.enterpriseAction = {
      setupMode: 'extension',
      pluginBindingId: 'plugin-unresolved',
      operation: 'create'
    };
    spec.graph.nodes.push(node);
    const text = { type: 'string' as const, enum: [], properties: [], required: [] };
    const schema = {
      type: 'object' as const,
      enum: [],
      properties: [
        {
          name: 'arguments',
          schema: {
            type: 'object' as const,
            enum: [],
            properties: [
              { name: 'title', schema: text },
              { name: 'format', schema: text }
            ],
            required: ['title', 'format']
          }
        }
      ],
      required: ['arguments']
    };
    const before = structuredClone(spec);
    const next = setWorkflowExtensionInputSchema(spec, node.id, schema);
    expect(spec).toEqual(before);
    expect(next.pluginBindings).toEqual(spec.pluginBindings);
    expect(next.dependencyRequirements).toEqual(spec.dependencyRequirements);
    expect(next.graph.nodes.find(({ id }) => id === node.id)?.inputs[0]?.schemaRef).toBe(
      '#/schemas/PluginRequest1'
    );
    expect(next.graph.schemas.find(({ name }) => name === 'PluginRequest1')?.schema).toEqual(
      schema
    );
    const edited = setWorkflowExtensionInputSchema(next, node.id, { ...schema, required: [] });
    expect(edited.graph.schemas.length).toBe(next.graph.schemas.length);
    // A copied node referencing the same schema must retain its own contract.
    const copy = structuredClone(edited.graph.nodes.find(({ id }) => id === node.id)!);
    copy.id = 'office-copy';
    edited.graph.nodes.push(copy);
    const isolated = setWorkflowExtensionInputSchema(edited, node.id, schema);
    expect(isolated.graph.nodes.find(({ id }) => id === 'office-copy')?.inputs[0]?.schemaRef).toBe(
      '#/schemas/PluginRequest1'
    );
    expect(isolated.graph.nodes.find(({ id }) => id === node.id)?.inputs[0]?.schemaRef).toBe(
      '#/schemas/PluginRequest2'
    );
    expect(() => setWorkflowExtensionInputSchema(spec, node.id, text)).toThrow('必须是对象');
    expect(() => setWorkflowExtensionInputSchema(spec, 'start', schema)).toThrow('扩展节点');
  });
});

describe('reconcileWorkflowResourceReferences', () => {
  it('removes orphaned node dependencies and plugin bindings while preserving referenced resources', () => {
    const spec = createInitialWorkflowSpec({
      key: 'reconcile-resources',
      name: '清理孤儿依赖',
      goal: '删除节点后清理资源元数据',
      sandbox: false
    });
    const model = createCatalogNode('ModelCall', 'model-used');
    const subWorkflow = createCatalogNode('SubWorkflow', 'workflow-used');
    const plugin = createCatalogNode('PluginCall', 'plugin-used');
    if (model.kind === 'ModelCall') model.config.modelCall.modelDependencyId = 'model-used';
    if (subWorkflow.kind === 'SubWorkflow') {
      subWorkflow.config.subWorkflow.workflowDependencyId = 'workflow-used';
      subWorkflow.config.subWorkflow.compensation = {
        workflowDependencyId: 'workflow-compensation'
      };
    }
    if (plugin.kind === 'PluginCall') plugin.config.pluginCall.pluginBindingId = 'binding-used';
    spec.graph.nodes.push(model, subWorkflow, plugin);
    spec.pluginBindings = [
      { id: 'binding-used', pluginDependencyId: 'plugin-used', operations: ['invoke'] },
      { id: 'binding-stale', pluginDependencyId: 'plugin-stale', operations: ['invoke'] }
    ];
    spec.dependencyRequirements = [
      { id: 'model-used', kind: 'model', revisionDigest: firstDigest },
      { id: 'workflow-used', kind: 'workflow', revisionDigest: firstDigest },
      { id: 'workflow-compensation', kind: 'workflow', revisionDigest: secondDigest },
      { id: 'plugin-used', kind: 'plugin', revisionDigest: firstDigest },
      { id: 'workflow-stale', kind: 'workflow', revisionDigest: secondDigest },
      { id: 'plugin-stale', kind: 'plugin', revisionDigest: secondDigest }
    ];

    const next = reconcileWorkflowResourceReferences(spec);

    expect(next.dependencyRequirements.map(({ id }) => id)).toEqual([
      'model-used',
      'workflow-used',
      'workflow-compensation',
      'plugin-used'
    ]);
    expect(next.pluginBindings.map(({ id }) => id)).toEqual(['binding-used']);
  });
});

function workflowWithModelNodes() {
  const spec = createInitialWorkflowSpec({
    key: 'resource-binding',
    name: 'resource binding',
    goal: 'test model binding',
    sandbox: false
  });
  spec.graph.nodes.push(
    createCatalogNode('ModelCall', 'model-primary'),
    createCatalogNode('ModelCall', 'model-secondary')
  );
  spec.dependencyRequirements = [
    {
      id: 'old-primary',
      kind: 'model',
      revisionDigest: firstDigest
    },
    {
      id: 'still-used',
      kind: 'model',
      revisionDigest: firstDigest
    },
    {
      id: 'unused-model',
      kind: 'model',
      revisionDigest: firstDigest
    },
    {
      id: 'plugin-primary',
      kind: 'plugin',
      revisionDigest: firstDigest
    }
  ];
  const [primary, secondary] = spec.graph.nodes.slice(-2);
  if (primary?.kind === 'ModelCall') {
    primary.config.modelCall.modelDependencyId = 'old-primary';
  }
  if (secondary?.kind === 'ModelCall') {
    secondary.config.modelCall.modelDependencyId = 'still-used';
  }
  return spec;
}

describe('bindWorkflowModelDependency', () => {
  it('updates the node and immutable dependency pin as one canonical change', () => {
    const next = bindWorkflowModelDependency(workflowWithModelNodes(), {
      nodeId: 'model-primary',
      modelCatalogId: 'K8UcMDe4FpQW',
      revisionDigest: secondDigest
    });

    expect(next.graph.nodes.find(({ id }) => id === 'model-primary')?.config).toMatchObject({
      modelCall: {
        modelDependencyId: 'K8UcMDe4FpQW'
      }
    });
    expect(next.dependencyRequirements).toContainEqual({
      id: 'K8UcMDe4FpQW',
      kind: 'model',
      revisionDigest: secondDigest
    });
  });

  it('keeps pins used by other nodes and removes stale model-only pins', () => {
    const next = bindWorkflowModelDependency(workflowWithModelNodes(), {
      nodeId: 'model-primary',
      modelCatalogId: 'K8UcMDe4FpQW',
      revisionDigest: secondDigest
    });

    expect(next.dependencyRequirements).toContainEqual({
      id: 'still-used',
      kind: 'model',
      revisionDigest: firstDigest
    });
    expect(next.dependencyRequirements).toContainEqual({
      id: 'plugin-primary',
      kind: 'plugin',
      revisionDigest: firstDigest
    });
    expect(next.dependencyRequirements.some(({ id }) => id === 'old-primary')).toBe(false);
    expect(next.dependencyRequirements.some(({ id }) => id === 'unused-model')).toBe(false);
  });

  it('rejects stale nodes and mutable revision identifiers', () => {
    const spec = workflowWithModelNodes();
    expect(() =>
      bindWorkflowModelDependency(spec, {
        nodeId: 'missing-model',
        modelCatalogId: 'catalog-model',
        revisionDigest: secondDigest
      })
    ).toThrow('模型调用节点已不存在');
    expect(() =>
      bindWorkflowModelDependency(spec, {
        nodeId: 'model-primary',
        modelCatalogId: 'catalog-model',
        revisionDigest: 'latest'
      })
    ).toThrow('模型版本摘要无效');
  });
});

function workflowWithAgentNodes() {
  const spec = createInitialWorkflowSpec({
    key: 'agent-resource-binding',
    name: 'agent resource binding',
    goal: 'test agent binding',
    sandbox: false
  });
  spec.graph.nodes.push(
    createCatalogNode('AgentCall', 'agent-primary'),
    createCatalogNode('AgentCall', 'agent-secondary')
  );
  const [primary, secondary] = spec.graph.nodes.slice(-2);
  if (primary?.kind === 'AgentCall') {
    primary.config.agentCall.agentDependencyId = 'revision-old';
  }
  if (secondary?.kind === 'AgentCall') {
    secondary.config.agentCall.agentDependencyId = 'revision-shared';
  }
  spec.dependencyRequirements = [
    { id: 'revision-old', kind: 'agent', revisionDigest: firstDigest },
    { id: 'revision-shared', kind: 'agent', revisionDigest: firstDigest },
    { id: 'revision-unused', kind: 'agent', revisionDigest: firstDigest },
    { id: 'model-primary', kind: 'model', revisionDigest: firstDigest }
  ];
  return spec;
}

describe('bindWorkflowAgentDependency', () => {
  it('binds the admitted revision and preserves dependencies used elsewhere', () => {
    const next = bindWorkflowAgentDependency(workflowWithAgentNodes(), {
      nodeId: 'agent-primary',
      revisionId: 'revision-released',
      revisionDigest: secondDigest
    });

    expect(next.graph.nodes.find(({ id }) => id === 'agent-primary')?.config).toMatchObject({
      agentCall: {
        agentDependencyId: 'revision-released'
      }
    });
    expect(next.dependencyRequirements).toContainEqual({
      id: 'revision-released',
      kind: 'agent',
      revisionDigest: secondDigest
    });
    expect(next.dependencyRequirements).toContainEqual({
      id: 'revision-shared',
      kind: 'agent',
      revisionDigest: firstDigest
    });
    expect(next.dependencyRequirements).toContainEqual({
      id: 'model-primary',
      kind: 'model',
      revisionDigest: firstDigest
    });
    expect(next.dependencyRequirements.some(({ id }) => id === 'revision-old')).toBe(false);
    expect(next.dependencyRequirements.some(({ id }) => id === 'revision-unused')).toBe(false);
  });

  it('rejects stale nodes and mutable revision aliases', () => {
    const spec = workflowWithAgentNodes();
    expect(() =>
      bindWorkflowAgentDependency(spec, {
        nodeId: 'missing-agent',
        revisionId: 'revision-released',
        revisionDigest: secondDigest
      })
    ).toThrow('智能体调用节点已不存在');
    expect(() =>
      bindWorkflowAgentDependency(spec, {
        nodeId: 'agent-primary',
        revisionId: 'revision-released',
        revisionDigest: 'latest'
      })
    ).toThrow('智能体版本摘要无效');
  });
});

function packagePlugin(
  pluginKey: string,
  overrides: Partial<{
    displayName: string;
    definitionRevisionDigest: string;
    projectionDigest: string;
    operations: string[];
  }> = {}
) {
  return {
    installationHandle: `${pluginKey}-installation`,
    packageKey: `${pluginKey}-suite`,
    packageVersion: '1.0.0',
    displayName: overrides.displayName ?? pluginKey,
    description: `${pluginKey} description`,
    projectionDigest: overrides.projectionDigest ?? firstDigest,
    policyReceiptDigest: firstDigest,
    componentKey: 'search',
    componentKind: 'mcp_server' as const,
    pluginKey,
    definitionRevisionDigest: overrides.definitionRevisionDigest ?? secondDigest,
    interfaceSchemaDigest: firstDigest,
    operations: overrides.operations ?? ['invoke'],
    protocol: 'mcp' as const
  };
}

describe('buildWorkflowPluginResources', () => {
  it('keeps installation choices distinct and restores the saved selection regardless of catalog order', () => {
    const first = { ...packagePlugin('search-connector'), installationHandle: 'first' };
    const second = { ...packagePlugin('search-connector'), installationHandle: 'second' };
    const choices = buildWorkflowPluginResources([first, second]);
    expect(new Set(choices.map((item) => item.bindingId)).size).toBe(2);
    const spec = createInitialWorkflowSpec({
      key: 'source-choice',
      name: 'source choice',
      goal: 'choose installed component',
      sandbox: false
    });
    spec.graph.nodes.push(createCatalogNode('PluginCall', 'call'));
    const next = bindWorkflowPluginDependency(spec, {
      nodeId: 'call',
      projectId: second.pluginKey,
      kind: 'plugin',
      operation: 'invoke',
      operations: second.operations,
      revisionDigest: second.definitionRevisionDigest,
      plugin: second
    });
    expect(next.pluginBindings[0]?.packageSource).toEqual({
      installationHandle: 'second',
      componentKey: second.componentKey
    });
    for (const catalog of [
      [first, second],
      [second, first]
    ]) {
      const restored = buildWorkflowPluginResources(catalog, next.pluginBindings);
      expect(
        restored.find((item) => item.bindingId === next.pluginBindings[0]?.id)?.plugin
          ?.installationHandle
      ).toBe('second');
    }
    expect(
      reconcileWorkflowResourceReferences(next).dependencyRequirements.some(
        (dep) => dep.id === 'second'
      )
    ).toBe(true);
    next.graph.nodes.push({
      ...createCatalogNode('PluginCall', 'other'),
      config: { pluginCall: { pluginBindingId: next.pluginBindings[0]!.id, operation: 'invoke' } }
    });
    expect(() =>
      bindWorkflowPluginDependency(next, {
        nodeId: 'call',
        projectId: first.pluginKey,
        kind: 'plugin',
        operation: 'invoke',
        operations: first.operations,
        revisionDigest: first.definitionRevisionDigest,
        plugin: first
      })
    ).toThrow('其他节点正在使用');
    expect(next.pluginBindings[0]?.packageSource?.installationHandle).toBe('second');
  });
  it('only exposes exact callable Plugin components', () => {
    const resources = buildWorkflowPluginResources([
      packagePlugin('search-connector', { displayName: '搜索插件' }),
      packagePlugin('invalid-definition', { definitionRevisionDigest: 'latest' }),
      packagePlugin('invalid-projection', { projectionDigest: 'active' })
    ]);

    expect(resources).toEqual([
      expect.objectContaining({
        bindingId: 'plugin-search-connector',
        dependencyId: 'search-connector',
        kind: 'plugin',
        name: '搜索插件 · search',
        operations: ['invoke']
      })
    ]);
    expect(
      workflowPluginResourcesForOperation(resources, 'invoke').map(({ bindingId }) => bindingId)
    ).toEqual(['plugin-search-connector']);
    expect(workflowPluginResourcesForOperation(resources, 'retrieve')).toEqual([]);
  });
});

describe('bindWorkflowPluginDependency', () => {
  it('binds the real declared operation instead of requiring a synthetic invoke alias', () => {
    const spec = createInitialWorkflowSpec({
      key: 'plugin-real-operation',
      name: 'plugin real operation',
      goal: 'bind a real MCP operation',
      sandbox: false
    });
    spec.graph.nodes.push(createCatalogNode('PluginCall', 'plugin-call'));

    const next = bindWorkflowPluginDependency(spec, {
      nodeId: 'plugin-call',
      projectId: 'Search Connector',
      kind: 'plugin',
      operation: 'search',
      operations: ['summarize', 'search'],
      revisionDigest: secondDigest
    });

    expect(next.graph.nodes.find(({ id }) => id === 'plugin-call')?.config).toMatchObject({
      pluginCall: {
        pluginBindingId: 'plugin-search-connector',
        operation: 'search'
      }
    });
    expect(next.pluginBindings).toContainEqual({
      id: 'plugin-search-connector',
      pluginDependencyId: 'search-connector',
      operations: ['search']
    });
  });

  it('rejects an operation that the selected plugin did not declare', () => {
    const spec = createInitialWorkflowSpec({
      key: 'plugin-operation-denied',
      name: 'plugin operation denied',
      goal: 'reject an undeclared operation',
      sandbox: false
    });
    spec.graph.nodes.push(createCatalogNode('PluginCall', 'plugin-call'));

    expect(() =>
      bindWorkflowPluginDependency(spec, {
        nodeId: 'plugin-call',
        projectId: 'Search Connector',
        kind: 'plugin',
        operation: 'delete',
        operations: ['search'],
        revisionDigest: secondDigest
      })
    ).toThrow('所选插件不支持操作 “delete”');
  });

  it('derives node operations and merges them into one immutable plugin binding', () => {
    const spec = createInitialWorkflowSpec({
      key: 'plugin-resource-binding',
      name: 'plugin resource binding',
      goal: 'test plugin binding',
      sandbox: false
    });
    spec.graph.nodes.push(
      createCatalogNode('PluginCall', 'plugin-call'),
      createCatalogNode('KnowledgeRetrieve', 'knowledge-retrieve')
    );

    const withCall = bindWorkflowPluginDependency(spec, {
      nodeId: 'plugin-call',
      projectId: 'Search Connector',
      kind: 'plugin',
      operations: ['invoke', 'retrieve'],
      revisionDigest: secondDigest
    });
    const withKnowledge = bindWorkflowPluginDependency(withCall, {
      nodeId: 'knowledge-retrieve',
      projectId: 'Search Connector',
      kind: 'plugin',
      operations: ['invoke', 'retrieve'],
      revisionDigest: secondDigest
    });

    expect(withKnowledge.graph.nodes.find(({ id }) => id === 'plugin-call')?.config).toMatchObject({
      pluginCall: {
        pluginBindingId: 'plugin-search-connector',
        operation: 'invoke'
      }
    });
    expect(
      withKnowledge.graph.nodes.find(({ id }) => id === 'knowledge-retrieve')?.config
    ).toMatchObject({
      knowledgeRetrieve: {
        pluginBindingId: 'plugin-search-connector',
        operation: 'retrieve'
      }
    });
    expect(withKnowledge.pluginBindings).toEqual([
      {
        id: 'plugin-search-connector',
        pluginDependencyId: 'search-connector',
        operations: ['invoke', 'retrieve']
      }
    ]);
    expect(withKnowledge.dependencyRequirements).toContainEqual({
      id: 'search-connector',
      kind: 'plugin',
      revisionDigest: secondDigest
    });
  });

  it('uses a plugin only when an enterprise node explicitly selects optional extension mode', () => {
    const spec = createInitialWorkflowSpec({
      key: 'enterprise-extension',
      name: 'enterprise extension',
      goal: 'test optional enterprise extension',
      sandbox: false
    });
    const email = createCatalogNode('SendEmail', 'send-email');
    email.config.enterpriseAction = {
      setupMode: 'extension',
      pluginBindingId: 'plugin-unresolved',
      operation: 'send-email'
    };
    spec.graph.nodes.push(email);

    const bound = bindWorkflowPluginDependency(spec, {
      nodeId: email.id,
      projectId: 'Office Bridge',
      kind: 'plugin',
      operation: 'send-email',
      operations: ['send-email'],
      revisionDigest: secondDigest
    });

    expect(bound.graph.nodes.find(({ id }) => id === email.id)?.config).toMatchObject({
      enterpriseAction: {
        setupMode: 'extension',
        pluginBindingId: 'plugin-office-bridge',
        operation: 'send-email'
      }
    });
  });

  it('rejects non-plugin nodes and mutable plugin aliases', () => {
    const spec = createInitialWorkflowSpec({
      key: 'invalid-plugin-resource',
      name: 'invalid plugin resource',
      goal: 'test invalid plugin binding',
      sandbox: false
    });
    expect(() =>
      bindWorkflowPluginDependency(spec, {
        nodeId: 'start',
        projectId: 'search-connector',
        kind: 'plugin',
        revisionDigest: secondDigest
      })
    ).toThrow('只能为插件调用、知识检索或企业节点的可选扩展选择插件');
    spec.graph.nodes.push(createCatalogNode('PluginCall', 'plugin-call'));
    expect(() =>
      bindWorkflowPluginDependency(spec, {
        nodeId: 'plugin-call',
        projectId: 'search-connector',
        kind: 'plugin',
        revisionDigest: 'latest'
      })
    ).toThrow('插件版本摘要无效');

    expect(() =>
      bindWorkflowPluginDependency(spec, {
        nodeId: 'plugin-call',
        projectId: 'knowledge-only',
        kind: 'skill' as never,
        operation: 'invoke',
        operations: ['retrieve'],
        revisionDigest: secondDigest
      })
    ).toThrow('工作流节点只能绑定可调用插件');

    spec.graph.nodes.push(createCatalogNode('KnowledgeRetrieve', 'knowledge-retrieve'));
    expect(() =>
      bindWorkflowPluginDependency(spec, {
        nodeId: 'knowledge-retrieve',
        projectId: 'invoke-only',
        kind: 'plugin',
        operations: ['invoke'],
        revisionDigest: secondDigest
      })
    ).toThrow('所选插件不支持知识检索');
  });
});

describe('workflowPluginOperationForResource', () => {
  it('keeps a supported current operation and otherwise selects a real declared operation', () => {
    const [resource] = buildWorkflowPluginResources([
      packagePlugin('search-connector', {
        operations: ['summarize', 'search']
      })
    ]);
    if (!resource) throw new Error('plugin fixture is required');

    expect(workflowPluginOperationForResource(resource, 'summarize')).toBe('summarize');
    expect(workflowPluginOperationForResource(resource, 'invoke')).toBe('search');
  });
});

describe('parallel and join resource binding', () => {
  it('pairs both directions, preserves renamed paths, and keeps Join branches synchronized', () => {
    const spec = createInitialWorkflowSpec({
      key: 'parallel-join-binding',
      name: 'parallel join binding',
      goal: 'test parallel join binding',
      sandbox: false
    });
    spec.graph.nodes.push(
      createCatalogNode('Parallel', 'parallel-work'),
      createCatalogNode('Join', 'join-work')
    );
    const parallel = spec.graph.nodes.find(({ id }) => id === 'parallel-work');
    if (parallel?.kind === 'Parallel') {
      parallel.config.parallel.branches = ['research', 'review'];
    }

    const paired = bindWorkflowStructuredJoin(spec, {
      sourceNodeId: 'parallel-work',
      joinNodeId: 'join-work'
    });
    expect(paired.graph.nodes.find(({ id }) => id === 'parallel-work')?.config).toMatchObject({
      parallel: {
        joinNodeId: 'join-work'
      }
    });
    expect(paired.graph.nodes.find(({ id }) => id === 'join-work')?.config).toMatchObject({
      join: {
        sourceNodeId: 'parallel-work',
        branches: ['research', 'review']
      }
    });
    paired.graph.nodes.push(
      createCatalogNode('Prompt', 'research-worker'),
      createCatalogNode('Prompt', 'review-worker')
    );
    paired.graph.controlEdges = [
      {
        from: { nodeId: 'parallel-work', port: 'research' },
        to: { nodeId: 'research-worker', port: 'control' }
      },
      {
        from: { nodeId: 'research-worker', port: 'success' },
        to: { nodeId: 'join-work', port: 'research' }
      },
      {
        from: { nodeId: 'parallel-work', port: 'review' },
        to: { nodeId: 'review-worker', port: 'control' }
      },
      {
        from: { nodeId: 'review-worker', port: 'success' },
        to: { nodeId: 'join-work', port: 'review' }
      }
    ];

    const changed = updateWorkflowParallelBranches(paired, 'parallel-work', [
      'research',
      'publish'
    ]);
    expect(changed.graph.nodes.find(({ id }) => id === 'parallel-work')?.config).toMatchObject({
      parallel: {
        branches: ['research', 'publish']
      }
    });
    expect(changed.graph.nodes.find(({ id }) => id === 'join-work')?.config).toMatchObject({
      join: {
        branches: ['research', 'publish']
      }
    });
    expect(changed.graph.controlEdges).toEqual([
      {
        from: { nodeId: 'parallel-work', port: 'research' },
        to: { nodeId: 'research-worker', port: 'control' }
      },
      {
        from: { nodeId: 'research-worker', port: 'success' },
        to: { nodeId: 'join-work', port: 'research' }
      },
      {
        from: { nodeId: 'parallel-work', port: 'publish' },
        to: { nodeId: 'review-worker', port: 'control' }
      },
      {
        from: { nodeId: 'review-worker', port: 'success' },
        to: { nodeId: 'join-work', port: 'publish' }
      }
    ]);
  });

  it('binds Condition to Join and keeps renamed branch lines intact', () => {
    const spec = createInitialWorkflowSpec({
      key: 'condition-join-binding',
      name: 'condition join binding',
      goal: 'test condition join binding',
      sandbox: false
    });
    spec.graph.nodes.push(
      createCatalogNode('Condition', 'decision'),
      createCatalogNode('Join', 'decision-join')
    );

    const paired = bindWorkflowStructuredJoin(spec, {
      sourceNodeId: 'decision',
      joinNodeId: 'decision-join'
    });
    expect(paired.graph.nodes.find(({ id }) => id === 'decision-join')?.config).toMatchObject({
      join: {
        sourceNodeId: 'decision',
        mode: 'any',
        branches: ['if', 'else']
      }
    });
    expect(
      paired.graph.controlEdges.filter(
        ({ from, to }) => from.nodeId === 'decision' || to.nodeId === 'decision-join'
      )
    ).toEqual([
      {
        from: { nodeId: 'decision', port: 'if' },
        to: { nodeId: 'decision-join', port: 'if' }
      },
      {
        from: { nodeId: 'decision', port: 'else' },
        to: { nodeId: 'decision-join', port: 'else' }
      }
    ]);

    const decision = paired.graph.nodes.find(({ id }) => id === 'decision');
    if (decision?.kind !== 'Condition') throw new Error('fixture requires Condition');
    const renamed = updateWorkflowDecisionBranches(
      paired,
      decision.id,
      decision.config.condition.branches.map((branch) => ({
        ...branch,
        name: 'approved'
      })),
      'otherwise'
    );

    expect(renamed.graph.nodes.find(({ id }) => id === 'decision-join')?.config).toMatchObject({
      join: {
        mode: 'any',
        branches: ['approved', 'otherwise']
      }
    });
    expect(
      renamed.graph.controlEdges.filter(
        ({ from, to }) => from.nodeId === 'decision' || to.nodeId === 'decision-join'
      )
    ).toEqual([
      {
        from: { nodeId: 'decision', port: 'approved' },
        to: { nodeId: 'decision-join', port: 'approved' }
      },
      {
        from: { nodeId: 'decision', port: 'otherwise' },
        to: { nodeId: 'decision-join', port: 'otherwise' }
      }
    ]);
  });

  it.each(['Wait', 'HumanApproval', 'EventReceive'] as const)(
    'binds %s success and timeout exits to an any-mode Join',
    (kind) => {
      const spec = createInitialWorkflowSpec({
        key: `${kind.toLowerCase()}-join-binding`,
        name: `${kind} join binding`,
        goal: 'test timed branch binding',
        sandbox: false
      });
      spec.graph.nodes.push(
        createCatalogNode(kind, 'timed-step'),
        createCatalogNode('Join', 'timed-step-join')
      );

      const paired = bindWorkflowStructuredJoin(spec, {
        sourceNodeId: 'timed-step',
        joinNodeId: 'timed-step-join'
      });

      expect(paired.graph.nodes.find(({ id }) => id === 'timed-step-join')?.config).toMatchObject({
        join: {
          sourceNodeId: 'timed-step',
          mode: 'any',
          branches: ['success', 'timeout']
        }
      });
      expect(
        paired.graph.controlEdges.filter(
          ({ from, to }) => from.nodeId === 'timed-step' || to.nodeId === 'timed-step-join'
        )
      ).toEqual([
        {
          from: { nodeId: 'timed-step', port: 'success' },
          to: { nodeId: 'timed-step-join', port: 'success' }
        },
        {
          from: { nodeId: 'timed-step', port: 'timeout' },
          to: { nodeId: 'timed-step-join', port: 'timeout' }
        }
      ]);
    }
  );

  it('keeps an authored error exit inside an exclusive structured Join', () => {
    const spec = createInitialWorkflowSpec({
      key: 'timed-error-join-binding',
      name: 'timed error join binding',
      goal: 'test error branch binding',
      sandbox: false
    });
    const wait = createCatalogNode('Wait', 'timed-step');
    wait.failurePolicy.mode = 'errorPort';
    spec.graph.nodes.push(wait, createCatalogNode('Join', 'timed-step-join'));

    const paired = bindWorkflowStructuredJoin(spec, {
      sourceNodeId: 'timed-step',
      joinNodeId: 'timed-step-join'
    });

    expect(paired.graph.nodes.find(({ id }) => id === 'timed-step-join')?.config).toMatchObject({
      join: {
        mode: 'any',
        branches: ['success', 'timeout', 'error']
      }
    });
    expect(
      paired.graph.controlEdges.filter(({ from }) => from.nodeId === 'timed-step')
    ).toHaveLength(3);
  });

  it('rejects stale or incompatible relationship targets', () => {
    const spec = createInitialWorkflowSpec({
      key: 'parallel-join-validation',
      name: 'parallel join validation',
      goal: 'test parallel join validation',
      sandbox: false
    });
    spec.graph.nodes.push(createCatalogNode('Parallel', 'parallel-work'));

    expect(() =>
      bindWorkflowStructuredJoin(spec, {
        sourceNodeId: 'parallel-work',
        joinNodeId: 'missing-join'
      })
    ).toThrow('汇聚节点已不存在');
    expect(() =>
      bindWorkflowStructuredJoin(spec, {
        sourceNodeId: 'start',
        joinNodeId: 'parallel-work'
      })
    ).toThrow('该节点没有可汇聚的分支出口');
  });
});
