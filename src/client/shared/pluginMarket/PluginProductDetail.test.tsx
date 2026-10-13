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
  fireEvent.click(screen.getByRole('tab', { name: '配置说明' }));
  expect(screen.getByRole('heading', { name: '配置范围' })).toBeTruthy();
  expect(screen.getByText('默认保留 300 条，保存后用于后续任务。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回说明' }));
  expect(screen.getAllByText('记录事件。').length).toBeGreaterThan(0);
});
