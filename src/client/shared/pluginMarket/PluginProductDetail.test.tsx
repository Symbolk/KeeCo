import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { PluginDisplayDocument } from './display';
import { executionItemToDisplay } from './display';
import { PluginProductDetail } from './PluginProductDetail';
import type { ExecutionPluginCatalogItemView } from '../api/types';

afterEach(cleanup);
const document: PluginDisplayDocument = {
  schemaVersion: 'tlaic.plugin.display/v1',
  product: {
    sourceNamespace: 'bundled',
    packageKey: 'monitor',
    name: '运行监测',
    summary: '诊断事件',
    documentation: '# 运行监测\n\n记录事件。',
    publisher: 'KeeCo',
    publisherOrigin: 'first-party',
    distributionSource: 'bundled',
    delivery: 'builtin-static',
    sceneTags: [],
    contracts: ['cordis.service']
  },
  release: null,
  context: { kind: 'enterprise', installation: 'installed', health: 'available' },
  actions: []
};

it('keeps Cordis identity and complete instructions in session details and opens the shared configuration guide', () => {
  const display = executionItemToDisplay({
    cordisDocument: document
  } as ExecutionPluginCatalogItemView);
  expect(display.product).toEqual(document.product);
  expect(display.release).toBeNull();
  expect(display.context.kind).toBe('selector');
  render(
    <PluginProductDetail
      document={display}
      documentationFiles={[
        {
          path: 'README.md',
          title: '插件说明',
          content: document.product.documentation!,
          digest: 'sha256:readme'
        },
        {
          path: 'configuration.md',
          title: '配置逻辑与表单',
          content: '# 配置范围\n\n默认保留 300 条，保存后用于后续任务。\n\n[返回说明](README.md)',
          digest: 'sha256:configuration'
        }
      ]}
    />
  );
  fireEvent.click(screen.getByText('相关文档'));
  fireEvent.click(screen.getByRole('button', { name: /配置逻辑与表单/ }));
  expect(screen.getByRole('heading', { name: '配置范围' })).toBeTruthy();
  expect(screen.getByText('默认保留 300 条，保存后用于后续任务。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回说明' }));
  expect(screen.getAllByText('记录事件。').length).toBeGreaterThan(0);
});

it('keeps plugin content and management separate and retains an unsaved management draft across detail and management views', () => {
  render(
    <PluginProductDetail
      document={document}
      installationContent={
        <label>
          连接草稿
          <input aria-label="连接草稿" defaultValue="" />
        </label>
      }
    />
  );
  expect(screen.getByText('记录事件。')).toBeTruthy();
  expect(screen.queryByRole('tablist')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '管理' }));
  fireEvent.change(screen.getByLabelText('连接草稿'), { target: { value: 'keep-this-draft' } });
  fireEvent.click(screen.getByRole('button', { name: '插件详情' }));
  expect(screen.getByText('记录事件。')).toBeTruthy();
  expect(screen.queryByRole('tablist')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '管理' }));
  expect(screen.getByDisplayValue('keep-this-draft')).toBeTruthy();
});
