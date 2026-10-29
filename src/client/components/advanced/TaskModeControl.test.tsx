import { ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskModeControl, TaskModeMenu } from './TaskModeControl';
import { Activity } from 'react';

afterEach(cleanup);
it('closes retained task menus on hide and allows reopening after return', async () => {
  const control = { value: 'execute' as const, onChange: vi.fn() };
  const content = <TaskModeControl control={control} />;
  const view = render(<Activity mode="visible">{content}</Activity>);
  fireEvent.click(screen.getByRole('button'));
  await screen.findByRole('menu');
  view.rerender(<Activity mode="hidden">{content}</Activity>);
  expect(screen.queryByRole('menu')).toBeNull();
  view.rerender(<Activity mode="visible">{content}</Activity>);
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(await screen.findByRole('menu')).toBeTruthy();
});
it('keeps all task actions disabled in the embedded menu while showing the reason', () => {
  const onChange = vi.fn(),
    onGoal = vi.fn(),
    onClose = vi.fn();
  render(
    <TaskModeMenu
      onClose={onClose}
      control={{
        value: 'execute',
        onChange,
        disabledReason: '当前追加内容沿用运行中的任务方式',
        goal: { active: false, onSelect: onGoal }
      }}
    />
  );
  expect(screen.getByText('当前追加内容沿用运行中的任务方式')).toBeTruthy();
  for (const option of screen.getAllByRole('menuitemradio')) {
    expect((option as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(option);
  }
  expect(onChange).not.toHaveBeenCalled();
  expect(onGoal).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});
it('supports task selection, keyboard navigation and returning focus to the trigger', async () => {
  const onChange = vi.fn();
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <TaskModeControl control={{ value: 'execute', onChange }} />
    </ConfigProvider>
  );
  const trigger = screen.getByRole('button', { name: '任务方式：执行' });
  fireEvent.click(trigger);
  const options = await screen.findAllByRole('menuitemradio');
  await waitFor(() => expect(document.activeElement).toBe(options[2]));
  fireEvent.keyDown(options[2]!, { key: 'Home' });
  expect(document.activeElement).toBe(options[0]);
  fireEvent.keyDown(options[0]!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(options[1]);
  fireEvent.click(options[1]!);
  expect(onChange).toHaveBeenCalledWith('plan');
  expect(document.activeElement).toBe(trigger);
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
});

it('explains why an active-run steering input cannot change task mode', () => {
  const onChange = vi.fn();
  render(
    <TaskModeControl control={{ value: 'ask', disabledReason: '沿用当前任务方式', onChange }} />
  );
  const trigger = screen.getByRole('button', { name: '任务方式：问答' }) as HTMLButtonElement;
  expect(trigger.disabled).toBe(true);
  expect(trigger.title).toBe('沿用当前任务方式');
  fireEvent.click(trigger);
  expect(onChange).not.toHaveBeenCalled();
});

it('skips an unavailable goal option during keyboard navigation', async () => {
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <TaskModeControl
        control={{
          value: 'execute',
          onChange: vi.fn(),
          goal: { active: false, disabledReason: '当前执行器不可用', onSelect: vi.fn() }
        }}
      />
    </ConfigProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: '任务方式：执行' }));
  const options = await screen.findAllByRole('menuitemradio');
  await waitFor(() => expect(document.activeElement).toBe(options[2]));
  expect((options[3] as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(options[2]!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(options[0]);
  fireEvent.keyDown(options[0]!, { key: 'End' });
  expect(document.activeElement).toBe(options[2]);
});
