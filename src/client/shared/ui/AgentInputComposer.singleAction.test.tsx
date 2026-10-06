import { App as AntdApp } from 'antd';
import { Plug } from 'lucide-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentInputComposer, type AgentInputComposerProps } from './AgentInputComposer';

afterEach(cleanup);

const base: AgentInputComposerProps = {
  actionLayout: 'single',
  value: '',
  onValueChange: vi.fn(),
  onSubmit: vi.fn(),
  permission: 'on_demand',
  onPermissionChange: vi.fn()
};

it.each<Partial<AgentInputComposerProps>>([
  {
    attachments: [
      {
        localId: 'file',
        name: '计划.pdf',
        mediaType: 'application/pdf',
        sizeBytes: 20,
        state: 'ready'
      }
    ]
  },
  { messageReferences: [{ id: 'quote', role: 'user', author: '周鹏', content: '补充背景' }] },
  {
    contentReferences: [
      {
        id: 'selection',
        title: '计划.pptx',
        location: '第 1 页',
        items: [{ id: 'note', text: '缩短标题' }]
      }
    ]
  }
])('sends a content-only draft during execution: %j', (content) => {
  const onSubmit = vi.fn();
  const stop = vi.fn();
  render(composer({ ...content, onSubmit, execution: { busy: true, stop: { onAction: stop } } }));
  const send = screen.getByRole('button', { name: '发送消息' });
  expect(send.hasAttribute('disabled')).toBe(false);
  fireEvent.click(send);
  fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledTimes(2);
  expect(stop).not.toHaveBeenCalled();
});

function composer(props: Partial<AgentInputComposerProps> = {}) {
  return (
    <AntdApp>
      <AgentInputComposer {...base} {...props} />
    </AntdApp>
  );
}

it('uses one control for empty, sendable, submitting, interruptible and stopping states', () => {
  const onSubmit = vi.fn();
  const stop = vi.fn();
  const append = { onSteer: vi.fn(), onQueue: vi.fn() };
  const { container, rerender } = render(composer({ onSubmit, submitDisabled: false }));
  const action = () => {
    const controls = container.querySelectorAll<HTMLButtonElement>('.agent-home-send');
    expect(controls).toHaveLength(1);
    return controls[0]!;
  };
  expect(action().disabled).toBe(true);
  expect(action().dataset.actionState).toBe('disabled');
  rerender(composer({ value: '继续完善文档', onSubmit }));
  expect(action().dataset.actionState).toBe('send');
  fireEvent.click(action());
  expect(onSubmit).toHaveBeenCalledTimes(1);
  rerender(composer({ value: '继续完善文档', onSubmit, submitPending: true }));
  expect(action().disabled).toBe(true);
  fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledTimes(1);

  for (const placeholder of ['正在执行…', '请在上方填写补充信息…', '请在上方确认本次操作…']) {
    rerender(
      composer({
        value: '下一轮草稿',
        onSubmit,
        placeholder,
        execution: {
          busy: true,
          append,
          pause: { visible: true, onAction: vi.fn() },
          continue: { visible: true, onAction: vi.fn() },
          stop: { onAction: stop }
        }
      })
    );
    expect(action().dataset.actionState).toBe('send');
    expect(action().getAttribute('aria-label')).toBe('发送消息');
    fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), { key: 'Enter' });
    expect(screen.queryByRole('button', { name: '暂停执行' })).toBeNull();
    expect(screen.queryByRole('button', { name: /定位到对应消息/ })).toBeNull();
  }
  expect(onSubmit).toHaveBeenCalledTimes(4);
  fireEvent.click(action());
  expect(onSubmit).toHaveBeenCalledTimes(5);
  expect(stop).not.toHaveBeenCalled();
  rerender(composer({ execution: { busy: true, stop: { onAction: stop } } }));
  expect(action().dataset.actionState).toBe('interrupt');
  fireEvent.click(action());
  expect(stop).toHaveBeenCalledTimes(1);
  expect(append.onSteer).not.toHaveBeenCalled();
  expect(append.onQueue).not.toHaveBeenCalled();
  rerender(composer({ execution: { busy: true, stop: { onAction: stop, pending: true } } }));
  expect(action().disabled).toBe(true);
  expect(action().dataset.actionState).toBe('disabled');
  fireEvent.click(action());
  expect(stop).toHaveBeenCalledTimes(1);
});

it('does not submit an empty, blocked, or uploading draft through Enter', () => {
  const onSubmit = vi.fn();
  const { rerender } = render(composer({ onSubmit, submitDisabled: false }));
  for (const props of [
    { value: '', submitDisabled: false },
    { value: 'blocked', submitDisabled: true },
    { value: 'disabled', inputDisabled: true },
    {
      value: 'uploading',
      attachments: [
        {
          localId: 'upload',
          name: '文档.pdf',
          mediaType: 'application/pdf',
          sizeBytes: 10,
          state: 'uploading' as const
        }
      ]
    }
  ]) {
    rerender(composer({ ...props, onSubmit }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: '消息输入' }), { key: 'Enter' });
    expect((screen.getByRole('button', { name: '发送消息' }) as HTMLButtonElement).disabled).toBe(
      true
    );
  }
  expect(onSubmit).not.toHaveBeenCalled();
});

it('can interrupt pending admission while retaining the submitted draft', () => {
  const onSubmit = vi.fn();
  const stop = vi.fn();
  render(
    composer({
      value: '尚未获准的消息',
      onSubmit,
      submitPending: true,
      execution: { busy: true, stop: { onAction: stop } }
    })
  );
  const input = screen.getByRole('textbox', { name: '消息输入' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '中断执行' }));
  expect(stop).toHaveBeenCalledTimes(1);
  expect((input as HTMLTextAreaElement).value).toBe('尚未获准的消息');
});

it('shows selected plugin operations as one removable chip while retaining the operation picker', () => {
  const onToggle = vi.fn();
  const items = ['读取文档', '编辑文档'].map((name, index) => ({
    id: `office-${index}`,
    name,
    group: 'Office',
    selectionGroup: { id: 'office', name: 'Office' },
    selected: true
  }));
  const { container } = render(
    composer({
      capabilities: [
        { id: 'tool', label: '工具', description: '工具', icon: Plug, items, onToggle }
      ]
    })
  );
  expect(container.querySelectorAll('.agent-home-composer-capability')).toHaveLength(1);
  expect(screen.getByText('Office')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '移除工具 Office' }));
  expect(onToggle).toHaveBeenCalledWith(items[0], false);
  expect(onToggle).toHaveBeenCalledWith(items[1], false);
});
