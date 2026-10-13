import { App } from 'antd';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeModeCatalog, RuntimeModeItem } from '../../shared/api/runtimeModes';
import { AgentInputComposer } from './AgentInputComposer';
import { RuntimeModeMenu } from './RuntimeModeMenu';

const external: RuntimeModeItem = {
  id: 'opaque-tenth',
  revision: 'digest-3',
  name: '新增实验模式',
  summary: '来自新安装的插件',
  mechanism: { name: 'Independent mechanism', idea: '以真实回执推进任务' },
  packageKey: 'vendor.example',
  packageName: '示例插件',
  providerVersion: '3',
  group: 'installed',
  available: true,
  reasonCode: '',
  reason: ''
};
const unavailable: RuntimeModeItem = {
  ...external,
  id: 'needs-binding',
  name: '等待配置',
  available: false,
  reasonCode: 'binding_required',
  reason: '请先绑定已发布流程'
};
const catalog: RuntimeModeCatalog = {
  revision: 'catalog-1',
  defaultId: external.id,
  items: [external, unavailable]
};

describe('plugin runtime mode selection', () => {
  afterEach(cleanup);
  it('renders an unknown plugin with its mechanism and unavailability reason', () => {
    const onSelect = vi.fn();
    render(
      <RuntimeModeMenu
        control={{ catalog, selected: external, onSelect, onReload: vi.fn() }}
        onClose={vi.fn()}
      />
    );
    expect(screen.getAllByText('以真实回执推进任务')).toHaveLength(2);
    expect(screen.getByRole('menuitemradio', { name: /新增实验模式/ }).getAttribute('title')).toBe(
      external.summary
    );
    const disabled = screen.getByRole('menuitemradio', { name: /等待配置/ });
    expect(disabled.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(disabled);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText('请先绑定已发布流程')).toBeTruthy();
  });
  it('supports arrow navigation and escape without changing selection', () => {
    const onSelect = vi.fn(),
      onClose = vi.fn();
    render(
      <RuntimeModeMenu
        control={{ catalog, onSelect, onReload: vi.fn() }}
        onClose={onClose}
        autoFocus
      />
    );
    const options = screen.getAllByRole('menuitemradio');
    expect(options[0].getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(options[0]);
    fireEvent.keyDown(options[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(options[1]);
    fireEvent.keyDown(options[1], { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('shows the selected plugin inside the input after closing the plus popup without changing the draft', async () => {
    const onSelect = vi.fn(),
      onSubmit = vi.fn();
    const initial = { ...external, id: 'initial-mode', name: 'ReAct' };
    const defaultMode = { ...external, id: 'default-mode', name: '默认机制' };
    function Composer() {
      const [value, setValue] = useState('保留这份草稿 ');
      const [selected, setSelected] = useState(initial);
      return (
        <AgentInputComposer
          value={value}
          onValueChange={setValue}
          onSubmit={onSubmit}
          runtimeModes={{
            catalog: {
              ...catalog,
              defaultId: defaultMode.id,
              items: [defaultMode, initial, ...catalog.items]
            },
            selected,
            active: { ...external, name: '旧执行机制' },
            onSelect: (mode) => {
              setSelected(mode);
              onSelect(mode);
            },
            onReload: vi.fn()
          }}
        />
      );
    }
    render(
      <App>
        <Composer />
      </App>
    );
    expect(screen.queryByRole('button', { name: /选择执行机制/ })).toBeNull();
    const input = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement;
    const selectedMode = screen.getByRole('status', { name: '已选执行机制' });
    const inputStack = input.closest('.agent-composer__input-stack');
    expect(inputStack).not.toBeNull();
    expect(within(inputStack as HTMLElement).getByRole('status', { name: '已选执行机制' })).toBe(
      selectedMode
    );
    expect(selectedMode.textContent).toBe('机制ReAct');
    input.setSelectionRange(input.value.length, input.value.length);
    fireEvent.select(input);
    fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '执行机制' }));
    const option = await screen.findByRole('menuitemradio', { name: /新增实验模式/ });
    expect(screen.getByText(/当前运行：旧执行机制/)).toBeTruthy();
    fireEvent.click(option);
    expect(onSelect).toHaveBeenCalledWith(external);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe('保留这份草稿 ');
    await waitFor(() => expect(screen.queryByRole('menu', { name: '添加内容' })).toBeNull());
    const currentMode = screen.getByRole('status', { name: '已选执行机制' });
    expect(currentMode.textContent).toBe('机制新增实验模式');
    expect(currentMode.textContent).not.toContain('旧执行机制');
    expect(currentMode.textContent).not.toContain(external.packageKey);
  });
  it('focuses the selected entry even when it is not the first option', () => {
    const selected = { ...external, id: 'second-mode', name: '另一个模式' };
    render(
      <RuntimeModeMenu
        control={{
          catalog: { ...catalog, items: [external, selected] },
          selected,
          onSelect: vi.fn(),
          onReload: vi.fn()
        }}
        onClose={vi.fn()}
        autoFocus
      />
    );
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /另一个模式/ }));
  });
  it('uses the same plugin directory in the plus menu', () => {
    const onSelect = vi.fn(),
      onSubmit = vi.fn();
    render(
      <App>
        <AgentInputComposer
          value="+"
          onValueChange={vi.fn()}
          onSubmit={onSubmit}
          runtimeModes={{ catalog, onSelect, onReload: vi.fn() }}
        />
      </App>
    );
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: '执行机制' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /新增实验模式/ }));
    expect(onSelect).toHaveBeenCalledWith(external);
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it('keeps loading failure and retry inside the plus popup', () => {
    const onReload = vi.fn();
    render(
      <App>
        <AgentInputComposer
          value="+"
          onValueChange={vi.fn()}
          onSubmit={vi.fn()}
          runtimeModes={{ error: '执行机制加载失败，请刷新重试', onSelect: vi.fn(), onReload }}
        />
      </App>
    );
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: '执行机制' }));
    expect(screen.getByRole('alert').textContent).toBe('执行机制加载失败，请刷新重试');
    expect(onReload).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '刷新执行机制' }));
    expect(onReload).toHaveBeenCalledTimes(2);
  });
});
