import { describe, expect, it } from 'vitest';
import type { MemoryItem } from '@tlaic/shared/api';
import { buildSourcePathTree, deriveMemoryGraph, filterMemoryItems } from './memoryItem';

const items: MemoryItem[] = [
  {
    id: 'persona',
    occurredAt: null,
    title: 'USER',
    summary: '用户人设',
    source: 'openclaw',
    kind: 'persona',
    sourcePath: 'persona/USER.md',
    rawMarkdown: '# USER',
    links: [],
    pluginStatus: 'none'
  },
  {
    id: 'memory-a',
    occurredAt: '2026-07-07T18:43:25+08:00',
    title: 'SD-WebUI 图片',
    summary: '生成一个女孩',
    source: 'openclaw',
    kind: 'memory',
    sessionId: 'same-session',
    sourcePath: 'memory/a.md',
    rawMarkdown: '图片',
    links: [],
    pluginStatus: 'none',
    sourceChannel: 'webchat'
  },
  {
    id: 'memory-b',
    occurredAt: '2026-07-07T18:44:25+08:00',
    title: '图片模型设置',
    summary: '调整图片模型',
    source: 'openclaw',
    kind: 'memory',
    sessionId: 'same-session',
    sourcePath: 'memory/b.md',
    rawMarkdown: '模型',
    links: [],
    pluginStatus: 'synced',
    sourceChannel: 'webchat'
  }
];

describe('memory workbench model', () => {
  it('derives persona, session and deterministic relationship edges', () => {
    const graph = deriveMemoryGraph(items, 'user-1', '张小明');
    expect(graph.nodes.some((node) => node.id === 'user:user-1')).toBe(true);
    expect(graph.nodes.find((node) => node.id === 'user:user-1')?.label).toBe('张小明');
    expect(graph.nodes.some((node) => node.label === 'user-1')).toBe(false);
    expect(graph.edges.some((edge) => edge.rel === 'persona')).toBe(true);
    expect(graph.edges.some((edge) => edge.rel === 'session')).toBe(true);
  });

  it('filters source, push status, keyword and date', () => {
    expect(
      filterMemoryItems(items, {
        source: 'openclaw',
        pluginStatus: 'synced',
        keyword: '模型',
        dateRange: ['2026-07-07', '2026-07-07']
      }).map((item) => item.id)
    ).toEqual(['memory-b']);
  });

  it('groups imported Markdown by source path with folders before files', () => {
    expect(
      buildSourcePathTree([
        {
          ...items[1],
          id: 'root-file',
          title: 'README.md',
          sourcePath: 'README.md'
        },
        {
          ...items[1],
          id: 'nested-file',
          title: 'profile.md',
          sourcePath: 'persona/profile.md'
        }
      ])
    ).toEqual([
      {
        key: 'persona',
        title: 'persona',
        isLeaf: false,
        children: [
          {
            key: 'nested-file',
            title: 'profile.md',
            isLeaf: true,
            children: undefined
          }
        ]
      },
      {
        key: 'root-file',
        title: 'README.md',
        isLeaf: true,
        children: undefined
      }
    ]);
  });
});
