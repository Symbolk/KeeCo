import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
it('keeps the phone file selector synchronized with document links and desktop navigation', () => {
  render(<PluginDocumentation files={files} />);
  const selector = screen.getByRole('combobox', { name: '文档文件' }) as HTMLSelectElement;
  fireEvent.change(selector, { target: { value: 'references/workflow.md' } });
  expect(screen.getByRole('heading', { name: '工作流程' })).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /工作流程.*references/ }).getAttribute('aria-current')
  ).toBe('page');
  fireEvent.click(screen.getByRole('button', { name: '返回说明' }));
  expect(selector.value).toBe('README.md');
  fireEvent.click(screen.getByRole('button', { name: /工作流程.*references/ }));
  expect(selector.value).toBe('references/workflow.md');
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
  expect(screen.getByRole('button', { name: /插件说明/ }).getAttribute('aria-current')).toBe(
    'page'
  );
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
