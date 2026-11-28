import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PluginDocumentation, resolvePluginDocument } from './PluginDocumentation';
const files = [
  {
    path: 'README.md',
    title: '插件说明',
    digest: 'readme',
    content:
      '# Skill Creator\n\n用 /skill-creator 创建技能。\n\n[查看流程](references/workflow.md)\n\n[不允许的文件](../../config/local.yaml)\n\n<script>bad()</script>'
  },
  {
    path: 'references/workflow.md',
    title: '工作流程',
    digest: 'workflow',
    content: '# 工作流程\n\n保存草稿、测试、确认发布。\n\n[返回说明](../README.md)'
  }
];
afterEach(cleanup);
it('keeps the folder selection synchronized with relative document links', () => {
  render(<PluginDocumentation files={files} />);
  fireEvent.click(screen.getByText('references'));
  fireEvent.click(within(screen.getByRole('tree')).getByText('workflow.md'));
  expect(screen.getByRole('heading', { name: '工作流程' })).toBeTruthy();
  expect(
    within(screen.getByRole('tree'))
      .getByText('workflow.md')
      .closest('[role="treeitem"]')
      ?.getAttribute('aria-selected')
  ).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '返回说明' }));
  expect(
    within(screen.getByRole('tree'))
      .getByText('README.md')
      .closest('[role="treeitem"]')
      ?.getAttribute('aria-selected')
  ).toBe('true');
  fireEvent.click(screen.getByText('references'));
  fireEvent.click(screen.getByRole('button', { name: '查看流程' }));
  expect(
    within(screen.getByRole('tree'))
      .getByText('workflow.md')
      .closest('[role="treeitem"]')
      ?.getAttribute('aria-selected')
  ).toBe('true');
});
it('reads README and relative reference files in place without navigation', () => {
  render(<PluginDocumentation files={files} />);
  expect(screen.getByRole('heading', { name: 'Skill Creator' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看流程' }));
  expect(screen.getByRole('heading', { name: '工作流程' })).toBeTruthy();
  expect(screen.getByText('保存草稿、测试、确认发布。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回说明' }));
  expect(screen.getByRole('heading', { name: 'Skill Creator' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '不允许的文件' })).toBeNull();
  expect(document.querySelector('script')).toBeNull();
  expect(
    within(screen.getByRole('tree'))
      .getByText('README.md')
      .closest('[role="treeitem"]')
      ?.getAttribute('aria-selected')
  ).toBe('true');
});
it('resolves only explicitly shipped documents and preserves older Markdown-only products', () => {
  expect(resolvePluginDocument('references/workflow.md', '../README.md', files)?.path).toBe(
    'README.md'
  );
  for (const href of [
    '../../config/local.yaml',
    'https://example.com/README.md',
    'javascript:alert(1)',
    '/README.md',
    '%zz',
    'missing.md'
  ])
    expect(resolvePluginDocument('README.md', href, files)).toBeUndefined();
  render(<PluginDocumentation files={[]} markdown={'# 旧版插件文档\n\n已有文档仍可阅读。'} />);
  expect(screen.getByRole('heading', { name: '旧版插件文档' })).toBeTruthy();
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('shows setup and usage while omitting internal metadata and developer sections', () => {
  render(
    <PluginDocumentation
      presentation="reading"
      files={[]}
      markdown={`---
entry: internal-runtime
---
# 使用说明
连接账号。

## 开发者自述
这段实现说明只给维护者。

### 技术架构
内部服务启动顺序。

## 遇到问题
断开后重新连接。`}
    />
  );
  expect(screen.getByText('连接账号。')).toBeTruthy();
  expect(screen.getByText('断开后重新连接。')).toBeTruthy();
  expect(screen.queryByText('开发者自述')).toBeNull();
  expect(screen.queryByText('内部服务启动顺序。')).toBeNull();
  expect(screen.queryByText('internal-runtime')).toBeNull();
});
