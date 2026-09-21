import { describe, expect, it } from 'vitest';
import type { CollaborationRunView } from '@tlaic/shared/api';
import {
  collaborationOverviewProgress,
  collaborationInputQuestionTitle,
  collaborationWorkspaceReferences
} from './collaborationOverviewModel';

describe('overview facts', () => {
  it('labels a pending interaction with its question rather than the host identity or schema', () => {
    expect(collaborationInputQuestionTitle('需要哪些资料？')).toBe('需要哪些资料？');
    expect(
      collaborationInputQuestionTitle(
        '```ask-human-help\n' +
          JSON.stringify({
            version: '1',
            id: 'ppt',
            title: 'PPT 制作需求',
            fields: [{ id: 'title', type: 'short_text', label: '主题' }]
          }) +
          '\n```'
      )
    ).toBe('PPT 制作需求');
    expect(collaborationInputQuestionTitle('```ask-human-help\ninvalid\n```')).toBe('补充信息');
  });
  it('does not invent a denominator for direct or unplanned work', () => {
    expect(collaborationOverviewProgress().percent).toBeUndefined();
    expect(
      collaborationOverviewProgress({
        steps: [],
        presentation: { label: '已完成' }
      } as unknown as CollaborationRunView).total
    ).toBe(0);
  });
  it('counts successful steps only, preserving failure and skipped work', () => {
    const run = {
      steps: ['succeeded', 'failed', 'skipped', 'running'].map((status, index) => ({
        id: `${index}`,
        status,
        agentName: '执行者'
      })),
      presentation: { label: '进行中' }
    } as unknown as CollaborationRunView;
    expect(collaborationOverviewProgress(run)).toMatchObject({
      total: 4,
      completed: 1,
      percent: 25,
      currentStep: { id: '3' }
    });
  });
  it('keeps uploaded sources out of generated artifact counts', () => {
    const references = collaborationWorkspaceReferences([
      { id: 'u', kind: 'upload', title: '原始资料.pdf' },
      { id: 'c', kind: 'citation', title: '引用' },
      { id: 'g', kind: 'generated', title: '新报告.md' }
    ]);
    expect(references.artifacts.map((item) => item.id)).toEqual(['g']);
    expect(references.sources.map((item) => item.id)).toEqual(['u', 'c']);
    expect(
      collaborationWorkspaceReferences([
        { id: 'g', kind: 'generated', title: '新报告.md' },
        { id: 'a', kind: 'agent', title: '周报助手' }
      ]).artifacts.map((item) => item.id)
    ).toEqual(['g']);
  });
});
