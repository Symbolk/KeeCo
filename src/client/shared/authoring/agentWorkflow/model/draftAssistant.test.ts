import { describe, expect, it, vi } from 'vitest';
import { createGuidedWorkflowSpec } from './agentDraftFactory';
import { parseDraftAssistantResponse, requestDraftAssistantProposal } from './draftAssistant';
import {
  NON_AUTHORABLE_WORKFLOW_NODE_KINDS,
  WORKFLOW_AUTHORABLE_NODE_KINDS
} from './workflowAuthoringRules';

const spec = createGuidedWorkflowSpec({
  key: 'support-agent',
  name: '支持智能体',
  goal: '回答支持问题',
  sandbox: false
});

describe('draftAssistant', () => {
  it('uses the tenant MaaS contract and returns reviewable draft commands only', async () => {
    const complete = vi.fn().mockResolvedValue({
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: JSON.stringify({
              version: 1,
              summary: '增加整理回答的提示节点。',
              operations: [
                {
                  type: 'disconnect',
                  fromNodeId: 'compose-answer',
                  fromPort: 'success',
                  toNodeId: 'end',
                  toPort: 'control'
                },
                {
                  type: 'addNode',
                  kind: 'Prompt',
                  nodeId: 'final answer',
                  promptTemplate: '整理并输出最终回答。'
                },
                {
                  type: 'connect',
                  fromNodeId: 'compose-answer',
                  fromPort: 'success',
                  toNodeId: 'final answer',
                  toPort: 'control'
                },
                {
                  type: 'connect',
                  fromNodeId: 'final answer',
                  fromPort: 'success',
                  toNodeId: 'end',
                  toPort: 'control'
                }
              ]
            })
          },
          finish_reason: 'stop'
        }
      ]
    });

    const proposal = await requestDraftAssistantProposal(
      {
        spec,
        instruction: '增加一个整理最终回答的提示节点',
        model: 'tenant/model-1'
      },
      complete
    );
    const request = complete.mock.calls[0]?.[0];
    const payload = proposal as unknown as Record<string, unknown>;

    expect(request.model).toBe('tenant/model-1');
    expect(request.max_tokens).toBeUndefined();
    expect(request.response_format).toEqual({ type: 'json_object' });
    expect(request.messages[0]?.content).toContain('模型调用必须使用原子 ModelCall 节点');
    expect(request.tlaicTrace).toMatchObject({
      callerType: 'self_gateway',
      callerRuntime: 'workflow-draft-assistant',
      mode: 'workflow'
    });
    expect(proposal.commands).toHaveLength(4);
    expect(proposal.commands[1]).toMatchObject({
      type: 'add-node',
      node: { id: 'final-answer', kind: 'Prompt' }
    });
    expect(proposal.commands[0]).toEqual({
      type: 'delete-edges',
      edgeIndexes: [1]
    });
    expect(proposal.changes).toHaveLength(4);
    expect(payload.revision).toBeUndefined();
    expect(payload.release).toBeUndefined();
    expect(payload.runtimeRevision).toBeUndefined();
  });

  it('grounds the model in the shared node catalog and each current node port', async () => {
    const complete = vi.fn().mockResolvedValue({
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: JSON.stringify({
              version: 1,
              summary: '增加条件分支判断用户意图。',
              operations: [{ type: 'addNode', kind: 'Condition', nodeId: 'intent-condition' }]
            })
          },
          finish_reason: 'stop'
        }
      ]
    });

    const proposal = await requestDraftAssistantProposal(
      {
        spec,
        instruction: '增加一个条件分支节点判断用户意图',
        model: 'tenant/model-1'
      },
      complete
    );
    const request = complete.mock.calls[0]?.[0];
    const system = request.messages[0]?.content;

    for (const kind of WORKFLOW_AUTHORABLE_NODE_KINDS) {
      expect(system).toContain(kind);
    }
    expect(system).toContain('Condition（条件分支）');
    expect(system).toContain('WebhookCall（Webhook 请求）');
    expect(system).toContain('inputPorts');
    expect(system).not.toContain('- Schedule（');
    expect(system).not.toContain('- ToolLoop（');
    expect(proposal.changes[0]).toContain('条件分支');

    const context = JSON.parse(request.messages[1]?.content);
    expect(context.currentWorkflow.nodes).toEqual([
      { id: 'start', kind: 'Start', inputPorts: [], outputPorts: ['success'] },
      {
        id: 'compose-answer',
        kind: 'Prompt',
        inputPorts: ['control'],
        outputPorts: ['success']
      },
      { id: 'end', kind: 'End', inputPorts: ['control'], outputPorts: [] }
    ]);
  });

  it('supports updating an existing prompt through the closed v1 operation set', () => {
    const proposal = parseDraftAssistantResponse(
      spec,
      JSON.stringify({
        version: 1,
        summary: '更新现有提示词。',
        operations: [
          {
            type: 'updatePrompt',
            nodeId: 'compose-answer',
            promptTemplate: '请基于已知信息给出简洁回答。'
          }
        ]
      })
    );

    expect(proposal.commands[0]).toMatchObject({
      type: 'replace-node',
      node: {
        id: 'compose-answer',
        kind: 'Prompt',
        config: { prompt: { template: '请基于已知信息给出简洁回答。' } }
      }
    });
  });

  it('rejects disconnect operations that do not match an existing edge', () => {
    expect(() =>
      parseDraftAssistantResponse(
        spec,
        JSON.stringify({
          version: 1,
          summary: '断开不存在的连线。',
          operations: [
            {
              type: 'disconnect',
              fromNodeId: 'start',
              fromPort: 'success',
              toNodeId: 'compose-answer',
              toPort: 'missing'
            }
          ]
        })
      )
    ).toThrow('找不到要断开的连线');
  });

  it('rejects lifecycle fields and unknown operations instead of treating them as drafts', () => {
    expect(() =>
      parseDraftAssistantResponse(
        spec,
        JSON.stringify({
          version: 1,
          summary: '越权建议',
          operations: [{ type: 'publish', revision: { id: 'revision-1' } }],
          release: { id: 'release-1' }
        })
      )
    ).toThrow('未授权字段');

    expect(() =>
      parseDraftAssistantResponse(
        spec,
        JSON.stringify({
          version: 1,
          summary: '越权建议',
          operations: [{ type: 'publish' }]
        })
      )
    ).toThrow('不支持的草稿操作');
  });

  it.each([...NON_AUTHORABLE_WORKFLOW_NODE_KINDS])(
    'rejects non-authorable %s nodes before they enter the canvas',
    (kind) => {
      expect(() =>
        parseDraftAssistantResponse(
          spec,
          JSON.stringify({
            version: 1,
            summary: '添加当前构建页不支持的节点。',
            operations: [{ type: 'addNode', kind, nodeId: `unsupported-${kind}` }]
          })
        )
      ).toThrow('当前构建页暂不支持创建');
    }
  );
});
