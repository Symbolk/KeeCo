import { useState } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionPluginSelection } from '@keeco/contracts';
import { useSessionPlugins } from '../../shared/hooks/useSessionPlugins';
import { AgentInputComposer } from './AgentInputComposer';
import { SessionPluginComposer } from './SessionPluginComposer';
import type { ExecutionPluginCatalogItemView } from '../../shared/api/types';

const api = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn() }));
vi.mock('../../shared/api/client', () => ({ apiGet: api.get, apiCommand: api.command }));
vi.mock('../../shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: 'user', tenantId: 'tenant' } })
}));
const row = (name: string, inject: string[], provide: string[], configurable = false) => ({
  id: name,
  name,
  summary: `${name} Cordis 插件`,
  selectable: true,
  abilities: [],
  selection: { cordis: { sourceNamespace: 'test', packageKey: name }, operations: [] },
  composition: { entryId: name, name, inject, provide, configurable, config: {} }
});
function Entry({
  home,
  onSubmit
}: {
  home: boolean;
  onSubmit: (plugins: SessionPluginSelection[]) => void;
}) {
  const [selected, setSelected] = useState<SessionPluginSelection[]>([]);
  const plugins = useSessionPlugins(selected, setSelected);
  return (
    <AgentInputComposer
      value="开始"
      onValueChange={() => {}}
      onSubmit={() => onSubmit(plugins.current)}
      actionLayout={home ? 'single' : undefined}
      features={{ voice: false }}
      pluginControl={plugins.control}
    />
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
describe('shared Cordis composition entry', () => {
  for (const home of [true, false])
    it(`${home ? 'home' : 'session'} combines dependency plugins, retains local config and submits the same plan`, async () => {
      api.get.mockResolvedValue({
        items: [row('格式', [], ['format'], true), row('报告', ['format'], [])]
      });
      api.command.mockResolvedValue({ entries: [] });
      const submit = vi.fn();
      render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <Entry home={home} onSubmit={submit} />
        </QueryClientProvider>
      );
      fireEvent.click(screen.getByRole('button', { name: '插件，当前 0 项' }));
      expect(await screen.findByText('会话插件组合')).toBeTruthy();
      fireEvent.click(await screen.findByRole('button', { name: '加入组合 报告' }));
      expect(screen.getByRole('heading', { name: '当前组合 · 2' })).toBeTruthy();
      fireEvent.click(screen.getByText('会话配置'));
      fireEvent.change(screen.getByRole('textbox', { name: '格式 会话配置' }), {
        target: { value: '{"language":"中文"}' }
      });
      fireEvent.click(screen.getByRole('button', { name: '保存组合' }));
      await waitFor(() =>
        expect(api.command).toHaveBeenCalledWith('/api/v1/session-plugins/compose', {
          plugins: [
            {
              cordis: { sourceNamespace: 'test', packageKey: '格式' },
              operations: [],
              config: { language: '中文' }
            },
            { cordis: { sourceNamespace: 'test', packageKey: '报告' }, operations: [] }
          ]
        })
      );
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '插件，当前 2 项' })).toBeTruthy()
      );
      fireEvent.click(screen.getByRole('button', { name: /发送/ }));
      expect(submit.mock.calls[0]?.[0][0].config).toEqual({ language: '中文' });
    });
});

for (const home of [true, false])
  it(`${home ? 'home' : 'session'} edits declared plugin fields and blocks invalid composition configuration`, async () => {
    const plugin = row('运行监测', [], ['monitor'], true);
    api.get.mockResolvedValue({
      items: [
        {
          ...plugin,
          composition: {
            ...plugin.composition,
            config: { capacity: 300 },
            configSchema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                capacity: {
                  type: 'integer',
                  title: '事件保留数量',
                  minimum: 1,
                  maximum: 10000,
                  default: 300
                }
              }
            }
          }
        }
      ]
    });
    api.command.mockResolvedValue({ entries: [] });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Entry home={home} onSubmit={vi.fn()} />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: '插件，当前 0 项' }));
    fireEvent.click(await screen.findByRole('button', { name: '加入组合 运行监测' }));
    fireEvent.click(screen.getByText('会话配置'));
    fireEvent.click(screen.getByText('高级配置（JSON）'));
    fireEvent.change(screen.getByRole('textbox', { name: '运行监测 会话配置' }), {
      target: { value: '{"capacity":0}' }
    });
    expect(screen.getByRole('button', { name: '保存组合' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('配置不符合插件声明');
    fireEvent.change(screen.getByRole('spinbutton', { name: '事件保留数量' }), {
      target: { value: '17' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存组合' }));
    await waitFor(() =>
      expect(api.command).toHaveBeenCalledWith('/api/v1/session-plugins/compose', {
        plugins: [
          {
            cordis: { sourceNamespace: 'test', packageKey: '运行监测' },
            operations: [],
            config: { capacity: 17 }
          }
        ]
      })
    );
  });

it('uses shared search and text save controls, and confirms removal before changing the draft', async () => {
  const item = {
    ...row('格式', [], ['format']),
    contract: 'test.format',
    category: 'test',
    providerName: 'test',
    availability: 'ready' as const,
    configurationRequired: false,
    configurationStatus: 'not_required' as const,
    removable: true,
    surfaces: []
  };
  render(
    <SessionPluginComposer
      open
      onClose={() => {}}
      items={[item]}
      selected={[item.selection]}
      onChange={() => {}}
      loading={false}
      onReload={() => {}}
    />
  );
  const search = screen.getByRole('textbox', { name: '搜索插件' });
  expect(search.closest('.tm-search-input')).toBeTruthy();
  fireEvent.change(search, { target: { value: '找不到的插件' } });
  expect(screen.queryByRole('button', { name: '已加入 格式' })).toBeNull();
  fireEvent.change(search, { target: { value: '' } });
  expect(screen.getByRole('button', { name: '已加入 格式' })).toBeTruthy();
  const save = screen.getByRole('button', { name: '保存组合' });
  expect(save.classList.contains('ant-btn-variant-text')).toBe(true);
  expect(save.classList.contains('ant-btn-color-primary')).toBe(true);
  expect(save.closest('.ant-modal-footer')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '移除 格式' }));
  expect(screen.getByRole('heading', { name: '当前组合 · 1' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: '当前组合 · 0' })).toBeTruthy());
});

it('opens a server-declared Office workbench without modifying the model plugin composition', () => {
  const item: ExecutionPluginCatalogItemView = { id: 'office', name: 'Office', summary: '办公文档', contract: 'cordis.module', category: 'tool', providerName: 'KeeCo', availability: 'ready', configurationRequired: false, configurationStatus: 'not_required', selectable: false, removable: false, abilities: [], surfaces: [], workbench: { kind: 'office', href: '/office' } };
  const change = vi.fn(); const close = vi.fn();
  function Location() { return <span aria-label="当前位置">{useLocation().pathname}</span>; }
  render(<MemoryRouter initialEntries={['/desktop']}><Location /><SessionPluginComposer open onClose={close} items={[item]} selected={[]} onChange={change} loading={false} onReload={() => {}} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('link', { name: '打开 Office 工作台' }));
  expect(screen.getByLabelText('当前位置').textContent).toBe('/office');
  expect(close).toHaveBeenCalledTimes(1);
  expect(change).not.toHaveBeenCalled();
});
