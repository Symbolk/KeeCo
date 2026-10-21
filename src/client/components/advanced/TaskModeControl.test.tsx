import { ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskModeControl } from './TaskModeControl';

afterEach(cleanup);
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
