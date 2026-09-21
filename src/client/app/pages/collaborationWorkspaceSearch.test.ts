import { describe, expect, it } from 'vitest';
import {
  collectCollaborationWorkspaceSearchItems,
  groupCollaborationWorkspaceSearchItems,
  matchesCollaborationWorkspaceSearch,
  selectCollaborationWorkspaceSearchItems
} from './collaborationWorkspaceSearch';

const catalog = collectCollaborationWorkspaceSearchItems({
  userMessages: [
    { id: 'run-1', content: '今天星期几' },
    { id: 'run-2', content: '   ' }
  ],
  agentMessages: [{ id: 'assistant-1', author: 'KeeCo', content: '今天是星期五。' }],
  collaborators: [{ id: 'human:1', name: '周鹏', type: 'human', role: 'owner' }],
  artifacts: [{ id: 'file-1', title: '休假余额.xlsx', kind: 'generated', detail: '执行过程产生' }],
  memories: [{ id: 'mem-1', summary: '<p>飞书日历还有 3 天假期</p>', source: 'recall' }]
});

describe('collaborationWorkspaceSearch', () => {
  it('collects searchable items with a section kind for each hit', () => {
    expect(catalog.map((item) => item.kind)).toEqual([
      'userMessage',
      'agentMessage',
      'collaborator',
      'artifact',
      'memory'
    ]);
    expect(catalog.find((item) => item.kind === 'memory')?.description).toBe('已召回');
    expect(catalog.find((item) => item.id === 'human:1')?.description).toBe('所有者');
  });

  it('matches across title and section metadata, then groups remaining hits', () => {
    expect(matchesCollaborationWorkspaceSearch(catalog[0]!, '')).toBe(true);
    expect(matchesCollaborationWorkspaceSearch(catalog[0]!, '星期')).toBe(true);
    expect(matchesCollaborationWorkspaceSearch(catalog[1]!, 'KeeCo')).toBe(true);
    expect(matchesCollaborationWorkspaceSearch(catalog[0]!, '假期')).toBe(false);

    const selected = selectCollaborationWorkspaceSearchItems(catalog, '飞书');
    expect(selected).toEqual([expect.objectContaining({ kind: 'memory', id: 'mem-1' })]);
    expect(
      groupCollaborationWorkspaceSearchItems(selected).map((section) => section.label)
    ).toEqual(['记忆']);
  });

  it('keeps empty-query results grouped in the workspace section order', () => {
    const sections = groupCollaborationWorkspaceSearchItems(
      selectCollaborationWorkspaceSearchItems(catalog, '')
    );

    expect(sections.map((section) => section.label)).toEqual([
      '用户消息',
      '智能体消息',
      '协作者',
      '产物',
      '记忆'
    ]);
  });
});
