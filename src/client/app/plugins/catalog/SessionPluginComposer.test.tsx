import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionPluginSelection } from '@keeco/contracts';
import { useSessionPlugins } from './useSessionPlugins';
import { AgentInputComposer } from '../../../components/advanced/AgentInputComposer';
import { SessionPluginComposer } from './SessionPluginComposer';

const api = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn() }));
vi.mock('../../../shared/api/client', () => ({ apiGet: api.get, apiCommand: api.command }));
vi.mock('../../../shared/auth', () => ({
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
function pluginAction(home: boolean, count: number) {
  const label = `插件，当前 ${count} 项`;
  if (!home) return screen.getByRole('button', { name: label });
  fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
  return screen.getByRole('option', { name: new RegExp(`插件.*已选择 ${count} 项`) });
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
      fireEvent.click(pluginAction(home, 0));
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
      if (home) {
        expect(pluginAction(true, 2)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
      } else {
        await waitFor(() => expect(pluginAction(false, 2)).toBeTruthy());
      }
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
    fireEvent.click(pluginAction(home, 0));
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
  expect(save.classList.contains('ant-btn-variant-solid')).toBe(true);
  expect(save.classList.contains('ant-btn-color-primary')).toBe(true);
  expect(save.closest('.ant-modal-footer')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '移除 格式' }));
  expect(screen.getByRole('heading', { name: '当前组合 · 1' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: '当前组合 · 0' })).toBeTruthy());
});

it('installs from the existing composer and reloads discovery without discarding the current draft', async () => {
  const reload = vi.fn();
  const existing = row('已有插件', [], []);
  const data = {
    ...row('数据', [], []),
    selectable: false,
    selection: undefined,
    statusDetail: '安装后可加入组合',
    lifecycle: { packageKey: 'keeco-data', action: 'install' as const, controlVersion: null }
  };
  api.command.mockResolvedValue({});
  render(
    <SessionPluginComposer
      open
      onClose={() => {}}
      items={[existing, data] as never}
      selected={[existing.selection]}
      onChange={() => {}}
      loading={false}
      onReload={reload}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '安装并启用' }));
  await waitFor(() =>
    expect(api.command).toHaveBeenCalledWith('/api/v1/session-plugins/lifecycle', data.lifecycle)
  );
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(screen.getByRole('heading', { name: '当前组合 · 1' })).toBeTruthy();
});

it('keeps the name and selection of a disabled plugin and resumes it without removing and re-adding', async () => {
  const enabled = row('数据', [], []);
  const stopped = {
    ...enabled,
    selectable: false,
    selection: undefined,
    cordisDocument: { product: { sourceNamespace: 'test', packageKey: '数据' } },
    statusDetail: '插件已停用',
    lifecycle: { packageKey: 'keeco-data', action: 'enable' as const, controlVersion: 2 }
  };
  const onChange = vi.fn();
  const props = {
    open: true,
    onClose: () => {},
    selected: [enabled.selection],
    onChange,
    loading: false,
    onReload: () => {}
  };
  const rendered = render(<SessionPluginComposer {...props} items={[stopped] as never} />);
  expect(screen.getByRole('button', { name: '已加入 数据' }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('button', { name: '移除 数据' })).toBeTruthy();
  expect(screen.queryByText('不可用插件')).toBeNull();
  api.command.mockResolvedValue({});
  fireEvent.click(screen.getByRole('button', { name: '启用' }));
  await waitFor(() =>
    expect(api.command).toHaveBeenCalledWith('/api/v1/session-plugins/lifecycle', stopped.lifecycle)
  );
  rendered.rerender(<SessionPluginComposer {...props} items={[enabled] as never} />);
  fireEvent.click(screen.getByRole('button', { name: '保存组合' }));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith([enabled.selection]));
});

it('keeps the conversation default out of manual selections while other plugins remain selectable', async () => {
  api.get.mockResolvedValue({
    items: [{ ...row('DataMind', [], []), defaultForSession: true }, row('报告', [], [])]
  });
  api.command.mockResolvedValue({ entries: [] });
  const submit = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Entry home={false} onSubmit={submit} />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: '插件，当前 0 项' }));
  await screen.findByText('会话内置');
  expect(screen.queryByRole('button', { name: '加入组合 DataMind' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '加入组合 报告' }));
  fireEvent.click(screen.getByRole('button', { name: '保存组合' }));
  await waitFor(() =>
    expect(api.command).toHaveBeenCalledWith('/api/v1/session-plugins/compose', {
      plugins: [{ cordis: { sourceNamespace: 'test', packageKey: '报告' }, operations: [] }]
    })
  );
});
