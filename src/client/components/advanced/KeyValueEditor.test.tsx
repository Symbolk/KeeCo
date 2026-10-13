import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { App } from 'antd';
import { KeyValueEditor } from './KeyValueEditor';
import type { KeyValueEntry } from './keyValueText';

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false
    })
  });
});

afterEach(async () => {
  await act(async () => {
    cleanup();
    // Ant Design's delayed modal state update can run after React unmounts.
    // Keep jsdom alive until that callback has settled.
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
});

function Harness({
  initial = [],
  onChange: onChangeProp,
  ...rest
}: Partial<ComponentProps<typeof KeyValueEditor>> & {
  initial?: KeyValueEntry[];
}) {
  const [value, setValue] = useState<KeyValueEntry[]>(initial);
  return (
    <App>
      <KeyValueEditor
        value={value}
        onChange={(entries) => {
          setValue(entries);
          onChangeProp?.(entries);
        }}
        {...rest}
      />
    </App>
  );
}

async function selectOption(combobox: HTMLElement, optionText: string) {
  fireEvent.mouseDown(combobox);
  const option = await screen.findByText(optionText);
  fireEvent.click(option);
}

describe('KeyValueEditor', () => {
  it('supports entry add, edit, and delete', () => {
    const onChange = vi.fn();
    render(<Harness initial={[]} onChange={onChange} sourceEditable={false} />);

    fireEvent.click(screen.getByRole('button', { name: '添加条目' }));
    expect(onChange).toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'FOO' } });
    fireEvent.change(screen.getByLabelText('值'), { target: { value: 'bar' } });

    const last = onChange.mock.calls.at(-1)?.[0] as KeyValueEntry[];
    expect(last).toEqual([{ name: 'FOO', source: 'literal', value: 'bar' }]);

    fireEvent.click(screen.getByRole('button', { name: '删除条目' }));
    expect(onChange.mock.calls.at(-1)?.[0]).toEqual(last);
    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));
    expect(onChange.mock.calls.at(-1)?.[0]).toEqual([]);
  });

  it('hides value and shows binding when source switches away from literal', async () => {
    render(
      <Harness
        initial={[{ name: 'FOO', source: 'literal', value: '1' }]}
        bindingOptions={[
          { label: '模型出口', value: 'model-egress' },
          { label: '配置投影', value: 'config' }
        ]}
      />
    );

    expect(screen.getByLabelText('值')).toBeTruthy();
    expect(screen.queryByLabelText('绑定')).toBeNull();

    await selectOption(screen.getByLabelText('来源'), '系统服务');

    expect(screen.queryByLabelText('值')).toBeNull();
    expect(screen.getByLabelText('绑定')).toBeTruthy();
  });

  it('round-trips entry mode through text mode', () => {
    const onChange = vi.fn();
    render(
      <Harness
        initial={[
          { name: 'FOO', source: 'literal', value: 'bar' },
          { name: 'SVC', source: 'systemService', binding: 'model-egress' }
        ]}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByText('文本模式'));
    const textarea = screen.getByLabelText('键值文本') as HTMLTextAreaElement;
    expect(textarea.value).toContain('FOO=bar');
    expect(textarea.value).toContain('SVC=@systemService:model-egress');

    fireEvent.change(textarea, {
      target: { value: 'FOO=baz\nSVC=@systemService:model-egress' }
    });

    fireEvent.click(screen.getByText('条目模式'));
    expect(screen.getByDisplayValue('FOO')).toBeTruthy();
    expect(screen.getByDisplayValue('baz')).toBeTruthy();
  });

  it('blocks switching to entry mode when text has parse errors', () => {
    render(<Harness initial={[{ name: 'FOO', source: 'literal', value: 'bar' }]} />);

    fireEvent.click(screen.getByText('文本模式'));
    fireEvent.change(screen.getByLabelText('键值文本'), {
      target: { value: 'not a valid line' }
    });

    fireEvent.click(screen.getByText('条目模式'));
    expect(screen.getByText('文本存在解析错误，请先修复后再切换到条目模式')).toBeTruthy();
    expect((screen.getByLabelText('键值文本') as HTMLTextAreaElement).value).toBe(
      'not a valid line'
    );
  });

  it('paste modal can merge or replace entries', async () => {
    const onChange = vi.fn();
    render(
      <Harness
        initial={[{ name: 'KEEP', source: 'literal', value: '1' }]}
        onChange={onChange}
        sourceEditable={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '从 .properties / .env 粘贴' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('粘贴文本'), {
      target: { value: 'KEEP=9\nNEW=2' }
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /确\s*认/ }));

    expect(onChange.mock.calls.at(-1)?.[0]).toEqual([
      { name: 'KEEP', source: 'literal', value: '9' },
      { name: 'NEW', source: 'literal', value: '2' }
    ]);

    fireEvent.click(screen.getByRole('button', { name: '从 .properties / .env 粘贴' }));
    const dialog2 = await screen.findByRole('dialog');
    fireEvent.click(within(dialog2).getByText('替换现有条目'));
    fireEvent.change(within(dialog2).getByLabelText('粘贴文本'), {
      target: { value: 'ONLY=1' }
    });
    fireEvent.click(within(dialog2).getByRole('button', { name: /确\s*认/ }));

    expect(onChange.mock.calls.at(-1)?.[0]).toEqual([
      { name: 'ONLY', source: 'literal', value: '1' }
    ]);
  });

  it('keeps locked names read-only and non-deletable', () => {
    const onChange = vi.fn();
    render(
      <Harness
        initial={[{ name: 'LOCKED', source: 'literal', value: '1' }]}
        onChange={onChange}
        lockedNames={[{ name: 'LOCKED', reason: '平台注入，不可修改' }]}
        sourceEditable={false}
      />
    );

    expect((screen.getByLabelText('名称') as HTMLInputElement).disabled).toBeTruthy();
    const deleteButton = screen.getByRole('button', { name: '锁定：平台注入，不可修改' });
    expect(deleteButton.hasAttribute('disabled')).toBeTruthy();
    fireEvent.click(deleteButton);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows inline validation for invalid names', () => {
    render(
      <Harness initial={[{ name: 'OK', source: 'literal', value: '' }]} sourceEditable={false} />
    );

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'bad-name' } });
    expect(screen.getByText(/名称仅允许大写字母/)).toBeTruthy();
  });

  it('shows a row error for an empty name', () => {
    render(
      <Harness initial={[{ name: '', source: 'literal', value: '' }]} sourceEditable={false} />
    );

    expect(screen.getByText('名称为空')).toBeTruthy();
  });

  it('shows a row error on later duplicate names and keeps the first clean', () => {
    render(
      <Harness
        initial={[
          { name: 'APP_ENV', source: 'literal', value: '1' },
          { name: 'APP_ENV', source: 'literal', value: '2' }
        ]}
        sourceEditable={false}
      />
    );

    expect(screen.getByText('重复的名称：APP_ENV')).toBeTruthy();
    const nameInputs = screen.getAllByLabelText('名称');
    expect(nameInputs).toHaveLength(2);
    const firstItem = nameInputs[0]!.closest('.ant-form-item');
    const secondItem = nameInputs[1]!.closest('.ant-form-item');
    expect(firstItem?.className.includes('ant-form-item-has-error')).toBeFalsy();
    expect(secondItem?.className.includes('ant-form-item-has-error')).toBeTruthy();
  });

  it('falls back to binding Input when bindingOptions is empty', () => {
    const onChange = vi.fn();
    render(
      <Harness
        initial={[{ name: 'FOO', source: 'systemService', binding: 'x' }]}
        onChange={onChange}
      />
    );

    const binding = screen.getByLabelText('绑定');
    expect(binding.tagName).toBe('INPUT');
    fireEvent.change(binding, { target: { value: 'new-binding' } });
    expect(onChange.mock.calls.at(-1)?.[0]).toEqual([
      { name: 'FOO', source: 'systemService', binding: 'new-binding' }
    ]);
  });
});
