import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentInputComposer } from './AgentInputComposer';
import { Activity } from 'react';

afterEach(cleanup);

it('removes permission portals when the retained composer is hidden and returns with its draft', async () => {
  const content = (
    <AgentInputComposer
      value="保留草稿"
      onValueChange={() => undefined}
      onSubmit={() => undefined}
    />
  );
  const view = render(<Activity mode="visible">{content}</Activity>);
  fireEvent.click(screen.getByRole('button', { name: '选择执行权限' }));
  await screen.findByRole('menu', { name: '执行权限' });
  view.rerender(<Activity mode="hidden">{content}</Activity>);
  expect(screen.queryByRole('menu', { name: '执行权限' })).toBeNull();
  view.rerender(<Activity mode="visible">{content}</Activity>);
  expect(screen.queryByRole('menu', { name: '执行权限' })).toBeNull();
  expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
    '保留草稿'
  );
  fireEvent.click(screen.getByRole('button', { name: '选择执行权限' }));
  expect(await screen.findByRole('menu', { name: '执行权限' })).toBeTruthy();
});

// UI callbacks only. No speech/model adapter is installed or replaced in this suite.
it('renders multiple plugin voice actions and preserves the unsent message', async () => {
  const first = vi.fn();
  const second = vi.fn();
  const change = vi.fn();
  render(
    <AgentInputComposer
      value="保留我的草稿"
      onValueChange={change}
      onSubmit={() => undefined}
      voiceActions={[
        { id: 'notes', label: '录制笔记', onExecute: first },
        { id: 'translation', label: '实时翻译', onExecute: second }
      ]}
      voiceMenuLabel="语音操作"
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '语音操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '实时翻译' }));
  expect(second).toHaveBeenCalledOnce();
  expect(first).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
    '保留我的草稿'
  );
});

it('keeps settings and other actions available when a contribution is unavailable', async () => {
  const blocked = vi.fn();
  const settings = vi.fn();
  render(
    <AgentInputComposer
      value="草稿"
      onValueChange={() => undefined}
      onSubmit={() => undefined}
      voiceActions={[
        { id: 'notes', label: '录制笔记', disabledReason: '尚未连接', onExecute: blocked }
      ]}
      voiceDisabledReason="麦克风正在使用"
      voiceMenuLabel="语音操作"
      onVoiceSettings={settings}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '语音操作' }));
  const action = await screen.findByRole('menuitem', { name: '录制笔记' });
  expect((action as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(action);
  expect(blocked).not.toHaveBeenCalled();
  expect((screen.getByRole('menuitem', { name: '语音输入' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  fireEvent.click(screen.getByRole('menuitem', { name: '语音设置' }));
  expect(settings).toHaveBeenCalledOnce();
});
