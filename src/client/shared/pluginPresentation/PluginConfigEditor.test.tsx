import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PluginConfigEditor } from './PluginConfigEditor';

afterEach(cleanup);
const schema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    capacity: {
      type: 'integer',
      minimum: 1,
      maximum: 10000,
      default: 300,
      title: '事件保留数量',
      description: '超出后淘汰最早事件。'
    }
  }
};

describe('plugin-owned configuration form', () => {
  it('renders fields and defaults, preserves edits and blocks invalid values including advanced JSON', () => {
    const change = vi.fn();
    const valid = vi.fn();
    render(
      <PluginConfigEditor
        name="社区监测插件"
        schema={schema}
        initialValue={{ capacity: 300 }}
        onChange={change}
        onValidityChange={valid}
      />
    );
    expect(screen.getByText('超出后淘汰最早事件。')).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: '事件保留数量' }), {
      target: { value: '17' }
    });
    expect(change).toHaveBeenLastCalledWith({ capacity: 17 });
    fireEvent.click(screen.getByText('高级配置（JSON）'));
    fireEvent.change(screen.getByRole('textbox', { name: '社区监测插件 会话配置' }), {
      target: { value: '{"capacity":0}' }
    });
    expect(screen.getByRole('alert').textContent).toContain('配置不符合插件声明');
    expect(valid).toHaveBeenLastCalledWith(false);
    fireEvent.change(screen.getByRole('textbox', { name: '社区监测插件 会话配置' }), {
      target: { value: '{}' }
    });
    expect(valid).toHaveBeenLastCalledWith(true);
    expect(change).toHaveBeenLastCalledWith({});
  });

  it('retains unknown nested configurations without inventing fields and rejects non-object JSON', () => {
    const change = vi.fn();
    const valid = vi.fn();
    render(
      <PluginConfigEditor
        name="嵌套插件"
        initialValue={{ nested: { language: '中文' } }}
        onChange={change}
        onValidityChange={valid}
      />
    );
    expect(screen.getByText('请按字段说明填写 JSON。')).toBeTruthy();
    const input = screen.getByRole('textbox', { name: '嵌套插件 会话配置' });
    fireEvent.change(input, { target: { value: '[]' } });
    expect(valid).toHaveBeenLastCalledWith(false);
    expect(change).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '{"nested":{"language":"中文"}}' } });
    expect(change).toHaveBeenLastCalledWith({ nested: { language: '中文' } });
    expect(valid).toHaveBeenLastCalledWith(true);
    fireEvent.change(input, { target: { value: '{' } });
    expect(valid).toHaveBeenLastCalledWith(false);
  });
});
