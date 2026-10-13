import { App as AntApp, ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExecutionPluginCatalogItemView, PluginConfigurationView } from '@keeco/shared/api';
import { CollaborationPluginModal } from './CollaborationPluginModal';
import { PluginCombinationModal } from './PluginCombinationModal';

const state = vi.hoisted(() => ({
  items: [] as ExecutionPluginCatalogItemView[],
  configuration: vi.fn(),
  save: vi.fn(),
  revise: vi.fn()
}));

vi.mock('@keeco/shared/hooks', () => ({
  useSessionPluginCatalog: () => ({ data: { items: state.items }, isLoading: false }),
  useCollaborationPluginCatalog: () => ({ data: { items: state.items }, isLoading: false }),
  useCollaborationPlugins: () => ({
    data: {
      selectedPluginIds: [],
      groups: [
        {
          stepId: 'step-1',
          agentName: '研究员',
          catalog: { items: [], availableItems: state.items, canRevise: false }
        }
      ]
    },
    isLoading: false
  }),
  useReviseCollaborationPlugins: () => ({ mutateAsync: state.revise, isPending: false }),
  usePluginConfiguration: (target: unknown) => state.configuration(target),
  useValidatePluginConfiguration: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSavePluginConfiguration: () => ({ mutateAsync: state.save, isPending: false }),
  useDisablePluginConfiguration: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeletePluginConfiguration: () => ({ mutateAsync: vi.fn(), isPending: false })
}));

beforeEach(() => {
  state.items = [
    {
      id: 'acme.search.search',
      packageKey: 'acme.search',
      pluginKey: 'search',
      name: '联网检索',
      contract: 'harness.tool.v1',
      category: 'tool',
      summary: '搜索资料',
      providerName: '插件市场',
      configurationRequired: true,
      configurationStatus: 'unconfigured',
      availability: 'unavailable',
      selectable: false,
      removable: false,
      abilities: [],
      surfaces: []
    }
  ];
  const view: PluginConfigurationView = {
    installationHandle: 'installation-1',
    packageKey: 'acme.search',
    pluginKey: 'search',
    schemaDigest: `sha256:${'a'.repeat(64)}`,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['endpoint'],
      properties: { endpoint: { type: 'string', title: '服务地址', format: 'uri' } }
    },
    bindings: [{ field: 'endpoint', target: 'endpoint' }],
    configuration: {
      present: false,
      scope: 'user',
      status: 'unconfigured',
      controlVersion: 0,
      configuredFields: []
    },
    effective: {
      source: 'none',
      resolutionDigest: '',
      configuredFields: [],
      overrideFields: [],
      inheritedFields: []
    }
  };
  state.configuration.mockReturnValue({ data: view, isLoading: false, refetch: vi.fn() });
  state.save.mockResolvedValue(view);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('personal plugin configuration entry', () => {
  it.each([
    ['planning', undefined],
    ['runtime', undefined],
    ['planning', 'installation-first'],
    ['runtime', 'installation-second']
  ] as const)(
    'opens the form from the %s modal for installation %s',
    async (mode, installationHandle) => {
      if (installationHandle) state.items[0] = { ...state.items[0], installationHandle };
      const change = vi.fn();
      render(
        <ConfigProvider theme={{token:{motion:false}}}><AntApp>
          {mode === 'planning' ? (
            <PluginCombinationModal
              open
              combination={{ collaborationPluginIds: [], agentOverrides: [] }}
              onChange={change}
              onClose={vi.fn()}
            />
          ) : (
            <CollaborationPluginModal open onClose={vi.fn()} />
          )}
        </AntApp></ConfigProvider>
      );

      const card = screen.getByText('联网检索').closest('article')!;
      expect(within(card).queryByRole('button', { name: '添加' })).toBeNull();
      fireEvent.click(within(card).getByRole('button', { name: '配置插件 联网检索' }));
      const drawer = await screen.findByRole('region', { name: '联网检索 · 插件详情' });
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      expect(within(drawer).getByRole('heading', { name: '我的配置' })).toBeTruthy();
      expect(state.configuration).toHaveBeenCalledWith({
        scope: 'self',
        ...(installationHandle ? { installationHandle } : {}),
        packageKey: 'acme.search',
        pluginKey: 'search'
      });
      fireEvent.change(within(drawer).getByLabelText('服务地址'), {
        target: { value: 'https://search.example' }
      });
      fireEvent.click(within(drawer).getByRole('button', { name: '保存配置' }));
      await waitFor(() =>
        expect(state.save).toHaveBeenCalledWith(
          expect.objectContaining({
            values: { endpoint: 'https://search.example' },
            expectedControlVersion: 0
          })
        )
      );
      expect(change).not.toHaveBeenCalled();
      expect(state.revise).not.toHaveBeenCalled();
      fireEvent.click(within(drawer).getByRole('button', { name: '返回插件目录' }));
      expect(screen.getByRole('button', { name: '配置插件 联网检索' })).toBeTruthy();
    },
    15_000
  );

  it('also permits a personal override for an already configured plugin', async () => {
    state.items[0] = {
      ...state.items[0],
      configurationStatus: 'configured',
      configurationSource: 'tenant',
      availability: 'ready',
      selectable: true
    };
    render(
      <ConfigProvider theme={{token:{motion:false}}}><AntApp>
        <PluginCombinationModal
          open
          combination={{ collaborationPluginIds: [], agentOverrides: [] }}
          onChange={vi.fn()}
          onClose={vi.fn()}
        />
      </AntApp></ConfigProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: '配置插件 联网检索' }));
    const drawer = await screen.findByRole('region', { name: '联网检索 · 插件详情' });
    expect(within(drawer).getByLabelText('服务地址')).toBeTruthy();
  });

  it('explains missing backend configuration identity without hiding the entry or guessing a key', async () => {
    state.items[0] = { ...state.items[0], packageKey: undefined, pluginKey: undefined };
    render(
      <ConfigProvider theme={{token:{motion:false}}}><AntApp>
        <PluginCombinationModal
          open
          combination={{ collaborationPluginIds: [], agentOverrides: [] }}
          onChange={vi.fn()}
          onClose={vi.fn()}
        />
      </AntApp></ConfigProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: '配置插件 联网检索' }));
    expect(await screen.findByText('插件配置服务尚未就绪')).toBeTruthy();
    expect(state.configuration).not.toHaveBeenCalled();
    expect(state.save).not.toHaveBeenCalled();
  });
});
