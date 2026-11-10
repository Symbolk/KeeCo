import type { ExecutionPluginCatalogItemView } from '@keeco/shared/api';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PluginDetailPanel } from './PluginDetailDrawer';
afterEach(cleanup);
const plugin: ExecutionPluginCatalogItemView = {
  id: 'search',
  name: '资料检索',
  contract: 'harness.tool.v1',
  category: 'tool',
  summary: '检索资料',
  providerName: 'KeeCo',
  configurationRequired: true,
  configurationStatus: 'unconfigured',
  availability: 'unavailable',
  selectable: false,
  removable: false,
  abilities: [],
  surfaces: []
};
describe('runtime plugin detail after legacy store removal', () => {
  it('reports the unavailable configuration entry without calling a retired service', () => {
    const close = vi.fn();
    render(<PluginDetailPanel plugin={plugin} onClose={close} />);
    expect(screen.getByText('此插件的配置入口尚未接通')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '保存配置' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回插件目录' }));
    expect(close).toHaveBeenCalledOnce();
  });
  it('retains a read-only record of the executed plugin', () => {
    render(<PluginDetailPanel plugin={plugin} onClose={vi.fn()} executionRecord />);
    expect(screen.getByText('本轮装载的能力')).toBeTruthy();
    expect(screen.queryByText('此插件的配置入口尚未接通')).toBeNull();
  });
});
