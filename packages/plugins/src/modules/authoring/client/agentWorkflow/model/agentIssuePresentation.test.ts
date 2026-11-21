import { describe, expect, it } from 'vitest';
import { presentAgentIssue } from './agentIssuePresentation';

describe('agent issue presentation', () => {
  it('uses the stable Agent reason without exposing internal field names', () => {
    const presentation = presentAgentIssue({
      code: 'configuration_mismatch',
      severity: 'error',
      path: 'graph.nodes[1].config.agentStep.instructions',
      message: 'graph.nodes[1].config.agentStep.instructions is required',
      nodeId: 'agent-step',
      reason: 'instructions_required'
    });

    expect(presentation).toMatchObject({
      title: '智能体任务还没有写清楚',
      guidance: '补充任务目标、执行边界和完成标准。'
    });
    expect(`${presentation.title}${presentation.guidance}`).not.toContain('instructions');
    expect(presentation.technicalDetails).toContain('instructions');
  });
});
