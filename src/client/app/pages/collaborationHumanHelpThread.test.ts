import { describe, expect, it } from 'vitest';
import type { CollaborationRunHistoryItemView } from '@keeco/shared/api';
import { formatAskHumanHelpReply } from '@keeco/plugins/builtin/sessions/client';
import { groupCollaborationHumanHelpTurns } from './collaborationHumanHelpThread';

const formFence = `\`\`\`ask-human-help
{"version":"1","id":"weekly","title":"周报信息收集","fields":[{"id":"work","type":"short_text","label":"本周工作","required":true}]}
\`\`\``;

function turn(runId: string, message: string, answer: string): CollaborationRunHistoryItemView {
  return {
    collaborationId: 'collaboration-1',
    runId,
    message,
    status: 'succeeded',
    strategy: 'supervisor',
    presentation: {
      lifecycle: 'terminal',
      stage: 3,
      label: '已完成',
      detail: '',
      activity: '',
      tone: 'success',
      allowedActions: []
    },
    goal: { id: 'goal', title: '周报', outcome: '', successCriteria: [] },
    steps: [
      {
        id: 'write',
        role: 'delegate',
        status: 'succeeded',
        agentName: 'KeeCo',
        attempt: 1,
        dependsOn: [],
        output: { answer }
      }
    ],
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: '2026-08-29T00:00:00Z',
    updatedAt: '2026-08-29T00:00:05Z'
  };
}

describe('groupCollaborationHumanHelpTurns', () => {
  it('keeps ordinary follow-ups as separate exchanges', () => {
    const first = turn('run-1', '帮我写周报', '先确认本周重点。');
    const second = turn('run-2', '再加上风险', '已补充风险。');
    expect(groupCollaborationHumanHelpTurns([first, second])).toEqual([[first], [second]]);
  });

  it('merges a submitted collection reply into the asking agent thread', () => {
    const asked = turn('run-1', '帮我写周报', `请补充：\n${formFence}`);
    const answered = turn(
      'run-2',
      formatAskHumanHelpReply('周报信息收集', ['- 本周工作：方案评审']),
      `请再确认风格。\n${formFence}`
    );
    const next = turn('run-3', '另外开一个新话题', '好的。');
    expect(groupCollaborationHumanHelpTurns([asked, answered, next])).toEqual([
      [asked, answered],
      [next]
    ]);
  });
});
