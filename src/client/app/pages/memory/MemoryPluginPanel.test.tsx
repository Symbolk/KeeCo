import { App as AntdApp } from 'antd';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryPluginHealth } from '@tlaic/shared/api';
import MemoryPluginPanel from './MemoryPluginPanel';

const hooks = vi.hoisted(() => ({
  useMemoryPluginSessions: vi.fn(),
  useSearchMemories: vi.fn()
}));

vi.mock('@tlaic/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/hooks')>();
  return {
    ...actual,
    useMemoryPluginSessions: hooks.useMemoryPluginSessions,
    useSearchMemories: hooks.useSearchMemories
  };
});

vi.mock('./MemoryPluginFilesPanel', () => ({
  default: () => <div>插件文件</div>
}));

describe('MemoryPluginPanel', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    hooks.useMemoryPluginSessions.mockReturnValue({
      data: { sessions: [] },
      isLoading: false
    });
    hooks.useSearchMemories.mockReturnValue({
      data: undefined,
      isPending: false,
      mutate: vi.fn()
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('shows plugin status without exposing its internal endpoint', () => {
    const health: MemoryPluginHealth = {
      status: 'online',
      connected: true,
      plugins: [],
      cordisPlugins: [
        {
          id: 'cordis:bundled:memory-workbench',
          contract: 'cordis.service',
          category: 'runtime',
          name: '记忆工作台',
          summary: '',
          providerName: 'KeeCo',
          availability: 'ready',
          configurationRequired: false,
          configurationStatus: 'not_required',
          selectable: false,
          removable: false,
          abilities: [],
          surfaces: []
        }
      ],
      connections: [
        {
          id: 'memory-plugin-internal-id',
          name: '记忆服务',
          baseUrl: 'http://memory-internal:1933',
          status: 'online'
        }
      ]
    };

    const { container } = render(
      <AntdApp>
        <MemoryPluginPanel
          health={health}
          pluginId="memory-plugin-internal-id"
          onPluginIdChange={vi.fn()}
        />
      </AntdApp>
    );

    expect(screen.getByText('Cordis 记忆插件')).toBeTruthy();
    expect(screen.getByText('记忆工作台')).toBeTruthy();
    expect(screen.getByText('1 个记忆连接在线')).toBeTruthy();
    expect(container.textContent).toContain('记忆服务 · 在线');
    expect(container.textContent).not.toContain('http://memory-internal:1933');
  });
});
