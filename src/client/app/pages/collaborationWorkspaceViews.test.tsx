import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollaborationMemoryWorkspace } from './collaborationWorkspaceViews';

const memory = vi.hoisted(() => ({ text: '' }));
vi.mock('@tlaic/shared/hooks', () => ({
  useCollaborationMemory: () => ({
    data: {
      documents: [
        {
          entityType: 'collaboration',
          entityId: 'collaboration-1',
          revision: 1,
          text: memory.text,
          canEditText: true
        },
        {
          entityType: 'user',
          entityId: 'user-1',
          label: '周鹏',
          revision: 1,
          text: '讨论需求时先明确使用者和目标。',
          private: '不应展示的隐私记忆',
          canEditText: true
        },
        ...['agent', 'team', 'tenant'].map((entityType) => ({
          entityType,
          entityId: `${entityType}-1`,
          label: `${entityType} shared memory`,
          revision: 1,
          text: '共享协作约定',
          canEditText: true
        }))
      ]
    },
    isLoading: false
  }),
  useUpdateCollaborationMemory: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
vi.mock('@tlaic/shared/ui', async () => {
  const actual = await vi.importActual<typeof import('@tlaic/shared/ui')>('@tlaic/shared/ui');
  return { ...actual, useResponsiveDrawerWidth: () => 480 };
});

afterEach(cleanup);

describe('collaboration memory layers', () => {
  it('renders model Markdown as visible memory layers and editable lists', async () => {
    memory.text =
      '## Semantic Memory\n- 关于事项本身的知识。\n\n## Episodic Memory\n- 过去发生过什么。\n\n## Procedural Memory\n- 怎样做更有效。\n\n## Collaboration Memory\n### Agent A 擅长什么\n- 证据。\n\n### Agent A × Agent B 配合效果\n- 证据。\n\n### Skill X 在什么场景表现好\n- 证据。\n\n### Tool Y 的可靠性\n- 证据。\n\n### 某种组合曾经成功/失败\n- 证据。';
    render(<CollaborationMemoryWorkspace collaborationId="collaboration-1" />);
    fireEvent.click(screen.getByRole('button', { name: '编辑记忆' }));
    const content = await screen.findByRole('textbox', { name: '协作记忆内容' });
    for (const name of [
      'Semantic Memory',
      'Episodic Memory',
      'Procedural Memory',
      'Collaboration Memory'
    ]) {
      expect(await within(content).findByRole('heading', { level: 2, name })).toBeTruthy();
    }
    for (const name of [
      'Agent A 擅长什么',
      'Agent A × Agent B 配合效果',
      'Skill X 在什么场景表现好',
      'Tool Y 的可靠性',
      '某种组合曾经成功/失败'
    ]) {
      expect(await within(content).findByRole('heading', { level: 3, name })).toBeTruthy();
    }
    expect(within(content).getAllByRole('listitem')).toHaveLength(8);
    expect(content.textContent).not.toContain('##');
  });

  it('shows usage records on a separate page and returns to memory', async () => {
    memory.text = '协作约定';
    render(
      <CollaborationMemoryWorkspace
        collaborationId="collaboration-1"
        traces={[
          {
            id: 'recall-1',
            source: 'recall',
            summary: '首页改版采用方案 B',
            layer: 'collaboration',
            occurredAt: '2026-09-12T01:24:00Z'
          }
        ]}
      />
    );
    expect(screen.queryByText('首页改版采用方案 B')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '使用记录' }));
    expect(await screen.findByText('首页改版采用方案 B')).toBeTruthy();
    expect(screen.getByText('首页改版采用方案 B').closest('.catalog-item')?.textContent).toContain(
      '已召回'
    );
    expect(screen.queryByRole('button', { name: '编辑记忆' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回记忆' }));
    expect(await screen.findByText('协作约定')).toBeTruthy();
    expect(screen.queryByText('首页改版采用方案 B')).toBeNull();
  });
});

it('keeps inherited memory separate and read-only, and filters by content', async () => {
  memory.text = '协作约定';
  render(<CollaborationMemoryWorkspace collaborationId="collaboration-1" />);
  expect(screen.queryByText('周鹏')).toBeNull();
  expect(screen.queryByRole('textbox', { name: '搜索记忆' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '成员记忆' }));
  expect(await screen.findByText('周鹏')).toBeTruthy();
  expect(screen.queryByText('只读')).toBeNull();
  expect(screen.queryByText('协作约定')).toBeNull();
  expect(screen.queryByRole('button', { name: '编辑记忆' })).toBeNull();
  fireEvent.click(screen.getByRole('textbox', { name: '协作记忆内容' }));
  expect(screen.queryByRole('toolbar')).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: '搜索记忆' }), {
    target: { value: '不存在的知识' }
  });
  expect(screen.queryByRole('textbox', { name: '协作记忆内容' })).toBeNull();
});

it('allows only the current member to edit public memory and never displays private memory', async () => {
  render(<CollaborationMemoryWorkspace collaborationId="collaboration-1" currentUserId="user-1" />);
  fireEvent.click(screen.getByRole('tab', { name: '成员记忆' }));
  const content = await screen.findByRole('textbox', { name: '协作记忆内容' });
  expect(content.textContent).toContain('讨论需求时先明确使用者和目标。');
  expect(screen.queryByText('不应展示的隐私记忆')).toBeNull();
  fireEvent.click(content);
  expect(content.getAttribute('contenteditable')).toBe('true');
  expect(screen.getByRole('toolbar')).toBeTruthy();
});

it.each(['智能体记忆', '团队记忆', '全局记忆'])(
  'keeps %s non-editable even with legacy edit permission',
  async (tab) => {
    render(
      <CollaborationMemoryWorkspace collaborationId="collaboration-1" currentUserId="user-1" />
    );
    fireEvent.click(screen.getByRole('tab', { name: tab }));
    const content = await screen.findByRole('textbox', { name: '协作记忆内容' });
    fireEvent.click(content);
    fireEvent.keyDown(content, { key: 'Enter' });
    expect(content.getAttribute('contenteditable')).toBe('false');
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(screen.queryByText('只读')).toBeNull();
    expect(screen.queryByRole('button', { name: '编辑记忆' })).toBeNull();
    expect(screen.queryByRole('button', { name: '点击开始编辑协作记忆' })).toBeNull();
  }
);
