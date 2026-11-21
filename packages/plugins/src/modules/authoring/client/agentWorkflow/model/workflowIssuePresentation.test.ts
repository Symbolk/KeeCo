import { describe, expect, it } from 'vitest';
import { presentWorkflowIssue } from './workflowIssuePresentation';
import type { WorkflowValidationIssue } from './workflowValidation';

function issue(
  code: WorkflowValidationIssue['code'],
  message: string,
  reason?: WorkflowValidationIssue['reason']
): WorkflowValidationIssue {
  return {
    code,
    message,
    path: 'graph.nodes[0]',
    severity: 'error',
    nodeId: 'model-call',
    ...(reason ? { reason } : {})
  };
}

describe('presentWorkflowIssue', () => {
  it('turns model dependency identifiers into a resource choice', () => {
    const presentation = presentWorkflowIssue(
      issue('unresolved_dependency', '模型依赖 “model-unresolved” 尚未绑定到固定版本。'),
      'ModelCall'
    );

    expect(presentation).toMatchObject({
      title: '还没有选择模型',
      guidance: '在“使用哪个模型”中选择一个已授权模型。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('model-unresolved');
    expect(presentation.technicalDetails).toContain('model-unresolved');
  });

  it('explains disconnected nodes without exposing node ids', () => {
    const presentation = presentWorkflowIssue(
      issue('unreachable_node', '节点 “model-call” 无法从工作流入口到达。'),
      'ModelCall'
    );

    expect(presentation.title).toBe('这一步还没有接入流程');
    expect(presentation.guidance).toContain('左侧入口');
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('model-call');
  });

  it('turns duplicate node ids into a recovery action that actually resolves the conflict', () => {
    const presentation = presentWorkflowIssue(
      issue('duplicate_node_id', '节点 “model-call” 使用了重复的 nodeId。'),
      'ModelCall'
    );

    expect(presentation).toMatchObject({
      title: '有两个步骤发生了冲突',
      guidance: '删除其中一个重复步骤，或重新添加该步骤后再保存。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('内部标识');
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('重命名');
    expect(presentation.technicalDetails).toContain('nodeId');
  });

  it('gives model input errors a concrete next action', () => {
    const presentation = presentWorkflowIssue(
      issue('configuration_mismatch', '请为模型调用选择提示词变量或填写固定文本。'),
      'ModelCall'
    );

    expect(presentation.title).toBe('还没有告诉模型要处理什么');
    expect(presentation.guidance).toContain('上游内容');
  });

  it('distinguishes required workflow model and plugin resources', () => {
    const missingModel = presentWorkflowIssue(
      issue('unresolved_dependency', '模型依赖 “model-unresolved” 尚未绑定到固定版本。'),
      'ModelCall'
    );
    const missingAbility = presentWorkflowIssue(
      issue('unresolved_dependency', '插件绑定尚未固定到可运行版本。'),
      'PluginCall'
    );

    expect(missingModel).toMatchObject({
      title: '还没有选择模型',
      guidance: '在“使用哪个模型”中选择一个已授权模型。'
    });
    expect(missingAbility).toMatchObject({
      title: '还没有选择要调用的插件',
      guidance: '选择一个可用的插件、技能或 MCP 操作。'
    });
  });

  it('turns an untouched decision rule into a direct authoring action', () => {
    const presentation = presentWorkflowIssue(
      issue(
        'configuration_mismatch',
        'graph.nodes[2].config.condition.branches[0].predicate is required',
        'decision_predicate_required'
      ),
      'Condition'
    );

    expect(presentation).toMatchObject({
      title: '分支条件还没设置',
      guidance: '选择上游变量并设置判断关系和值。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('predicate');
    expect(presentation.technicalDetails).toContain('predicate');
  });

  it('explains why an empty loop is not a completed workflow step', () => {
    const presentation = presentWorkflowIssue(
      issue(
        'configuration_mismatch',
        'graph.nodes[2].config.loop.collection is empty',
        'loop_collection_required'
      ),
      'Loop'
    );

    expect(presentation).toMatchObject({
      title: '还没有选择要循环处理的数据',
      guidance: '选择一个上游数组，或填写至少一项固定数据。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('collection');
  });

  it('points tool-loop placeholders to the model tool-call output', () => {
    const presentation = presentWorkflowIssue(
      issue(
        'expression_invalid',
        'graph.nodes[2].config.toolLoop.toolCalls is empty',
        'tool_loop_calls_required'
      ),
      'ToolLoop'
    );

    expect(presentation).toMatchObject({
      title: '还没有选择工具调用结果',
      guidance: '选择循环体内模型步骤输出的工具调用数组。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('toolCalls');
  });

  it('asks for an intentional data transform instead of accepting an empty result', () => {
    const presentation = presentWorkflowIssue(
      issue(
        'configuration_mismatch',
        'graph.nodes[2].config.transform.expression is empty',
        'transform_expression_required'
      ),
      'Transform'
    );

    expect(presentation).toMatchObject({
      title: '还没有设置转换结果',
      guidance: '选择上游内容并整理成这一步需要输出的数据。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('expression');
  });

  it('explains that a blank output would return an empty answer', () => {
    const presentation = presentWorkflowIssue(
      issue(
        'configuration_mismatch',
        'graph.nodes[2].inputs[0].expression is empty',
        'output_result_required'
      ),
      'Output'
    );

    expect(presentation).toMatchObject({
      title: '还没有设置最终返回内容',
      guidance: '选择要返回的上游结果，或填写固定内容。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('inputs');
  });

  it('turns a revoked plugin operation into a direct recovery action', () => {
    const presentation = presentWorkflowIssue(
      issue(
        'unresolved_dependency',
        'operation summarize is outside the binding',
        'plugin_operation_unavailable'
      ),
      'PluginCall'
    );

    expect(presentation).toMatchObject({
      title: '当前操作已经不可用',
      guidance: '重新选择这个插件仍然提供的操作。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('binding');
  });

  it('turns incomplete memory fields into choices a user can make', () => {
    const missingQuery = presentWorkflowIssue(
      issue(
        'configuration_mismatch',
        'graph.nodes[2].inputs[0].expression.query is empty',
        'memory_query_required'
      ),
      'MemoryRead'
    );
    const missingContent = presentWorkflowIssue(
      issue(
        'configuration_mismatch',
        'graph.nodes[3].inputs[0].expression.content is empty',
        'memory_content_required'
      ),
      'MemoryWrite'
    );

    expect(missingQuery).toMatchObject({
      title: '还没有设置要查找的记忆',
      guidance: '选择一个上游文本，或填写这次要查找的内容。'
    });
    expect(missingContent).toMatchObject({
      title: '还没有设置要保存的内容',
      guidance: '选择一个上游文本，或填写要保存到会话记忆的内容。'
    });
    expect(`${missingQuery.title}${missingQuery.guidance}`).not.toContain('query');
    expect(`${missingContent.title}${missingContent.guidance}`).not.toContain('content');
  });

  it('describes a missing knowledge plugin without exposing its runtime field name', () => {
    const presentation = presentWorkflowIssue(
      issue(
        'unresolved_dependency',
        'graph.nodes[2].config.knowledgeRetrieve.pluginBindingId is unresolved',
        'knowledge_source_required'
      ),
      'KnowledgeRetrieve'
    );

    expect(presentation).toMatchObject({
      title: '还没有选择知识来源',
      guidance: '选择一个已经启用的知识库或检索插件。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('query');
  });
});
