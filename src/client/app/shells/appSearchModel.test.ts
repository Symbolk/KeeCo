import { describe, expect, it } from 'vitest';
import {
  appAgentSearchHref,
  appPluginSearchHref,
  appCollaborationSearchHref,
  appSkillSearchHref,
  groupAppSearchItems,
  matchesAppSearch,
  selectAppSearchItems
} from './appSearchModel';

describe('appSearchModel', () => {
  it('matches any listed field and treats empty keyword as all', () => {
    expect(matchesAppSearch(['周报助手', 'ops.weekly'], '')).toBe(true);
    expect(matchesAppSearch(['周报助手', 'ops.weekly'], '周报')).toBe(true);
    expect(matchesAppSearch(['周报助手', 'ops.weekly'], 'WEEKLY')).toBe(true);
    expect(matchesAppSearch(['周报助手'], '插件')).toBe(false);
  });

  it('builds collaboration, agent, skill, and plugin destinations', () => {
    expect(appCollaborationSearchHref('collaboration-1', new URLSearchParams())).toBe(
      '/?cid=collaboration-1'
    );
    expect(appCollaborationSearchHref('collaboration-1', new URLSearchParams('id=agent-9'))).toBe(
      '/agent?id=agent-9&cid=collaboration-1'
    );
    expect(appAgentSearchHref('agent-1')).toBe('/market/agents/launch?id=agent-1');
    expect(appSkillSearchHref('skill-1')).toBe('/market/skill?id=skill-1');
    expect(appPluginSearchHref('plugin-1')).toBe('/market/plugin?id=plugin-1');
  });

  it('filters, limits, and groups results by kind', () => {
    const items = selectAppSearchItems(
      [
        { id: 'a', name: '周报助手', kind: 'agent' as const },
        { id: 'b', name: '会议纪要', kind: 'skill' as const },
        { id: 'c', name: '周报插件', kind: 'plugin' as const },
        { id: 'd', name: '无关项', kind: 'collaboration' as const }
      ],
      '周报',
      (item) => [item.name],
      (item) => ({ kind: item.kind, id: item.id, title: item.name, href: `/${item.id}` }),
      2
    );

    expect(items).toEqual([
      { kind: 'agent', id: 'a', title: '周报助手', href: '/a' },
      { kind: 'plugin', id: 'c', title: '周报插件', href: '/c' }
    ]);
    expect(groupAppSearchItems(items).map((section) => section.label)).toEqual(['智能体', '插件']);
  });
});
