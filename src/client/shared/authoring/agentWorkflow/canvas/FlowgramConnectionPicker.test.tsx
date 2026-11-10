import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlowgramConnectionPicker } from './FlowgramConnectionPicker';

afterEach(cleanup);

describe('FlowgramConnectionPicker', () => {
  it('filters materials and returns the selected next node', () => {
    const onSelect = vi.fn();
    render(
      <FlowgramConnectionPicker
        sourceTitle="条件分支"
        sourcePort="if"
        position={{ x: 120, y: 80 }}
        onSelect={onSelect}
        onClose={() => undefined}
      />
    );

    expect(screen.getByRole('dialog', { name: '选择下一个节点' })).toBeTruthy();
    expect(screen.getByText('条件分支 · 满足条件')).toBeTruthy();
    expect(screen.queryByText('选择后会接在当前出口之后。')).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: '搜索下一个节点' }), {
      target: { value: '大模型调用' }
    });
    fireEvent.click(screen.getByRole('button', { name: /大模型调用/ }));

    expect(onSelect).toHaveBeenCalledWith('ModelCall');
  });

  it('preserves recipe availability and the recipe key when inserting on a line', () => {
    const onSelect = vi.fn();
    const props = {
      sourceTitle: '开始',
      sourcePort: 'success',
      position: { x: 12, y: 20 },
      onSelect,
      onClose: () => undefined
    };
    const material = {
      key: 'ucp-dap-authorization' as const,
      pluginKey: 'ucp_dap_history' as const,
      operations: [],
      definitionRevisionDigest: '',
      available: false,
      unavailableReason: '此服务未装配'
    };
    const { rerender } = render(
      <FlowgramConnectionPicker {...props} securityMaterial={material} />
    );
    const recipeButton = () =>
      screen.getByRole('button', { name: /授权 SDK/ }) as HTMLButtonElement;
    expect(recipeButton().disabled).toBe(true);
    fireEvent.click(recipeButton());
    expect(onSelect).not.toHaveBeenCalled();
    rerender(
      <FlowgramConnectionPicker {...props} securityMaterial={{ ...material, available: true }} />
    );
    fireEvent.click(recipeButton());
    expect(onSelect).toHaveBeenCalledWith('ucp-dap-authorization');
  });

  it('closes with Escape without selecting a node', () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    render(
      <FlowgramConnectionPicker
        sourceTitle="提示词"
        sourcePort="success"
        position={{ x: 24, y: 24 }}
        onSelect={onSelect}
        onClose={onClose}
      />
    );

    fireEvent.keyDown(screen.getByRole('dialog', { name: '选择下一个节点' }), {
      key: 'Escape'
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('does not repeat line insertion behavior in the picker footer', () => {
    render(
      <FlowgramConnectionPicker
        sourceTitle="提示词"
        sourcePort="success"
        hasDownstream
        position={{ x: 24, y: 24 }}
        onSelect={() => undefined}
        onClose={() => undefined}
      />
    );

    expect(screen.queryByText('选择后会插入这条连线，原有下游步骤保持不变。')).toBeNull();
  });

  it('offers agent invocation without exposing the low-level tool-turn loop', () => {
    render(
      <FlowgramConnectionPicker
        sourceTitle="开始"
        sourcePort="success"
        position={{ x: 24, y: 24 }}
        onSelect={() => undefined}
        onClose={() => undefined}
      />
    );

    expect(screen.getByRole('button', { name: /智能体调用/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /大模型调用/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /提示词模板/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /数据转换/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /工具循环/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '显示高级节点' }));
    expect(screen.getByRole('button', { name: /大模型调用/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /数据转换/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /工具循环/ })).toBeNull();
  });

  it('keeps the node list scrollable without handing wheel or paging to the canvas', () => {
    const canvasWheel = vi.fn();
    render(
      <div onWheel={canvasWheel}>
        <FlowgramConnectionPicker
          sourceTitle="大模型调用"
          sourcePort="success"
          position={{ x: 24, y: 24 }}
          onSelect={() => undefined}
          onClose={() => undefined}
        />
      </div>
    );

    fireEvent.click(screen.getByRole('button', { name: '显示高级节点' }));
    const list = screen.getByRole('list', { name: '可选节点' });
    Object.defineProperties(list, {
      clientHeight: { configurable: true, value: 200 },
      scrollHeight: { configurable: true, value: 800 }
    });

    fireEvent.wheel(list);
    expect(canvasWheel).not.toHaveBeenCalled();

    fireEvent.keyDown(list, { key: 'End' });
    expect(list.scrollTop).toBe(800);
    fireEvent.keyDown(list, { key: 'Home' });
    expect(list.scrollTop).toBe(0);
  });
});
