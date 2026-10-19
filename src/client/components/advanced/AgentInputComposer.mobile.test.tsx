import { App } from '@keeco/components/basic';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentInputComposer, type AgentInputComposerProps } from './AgentInputComposer';

beforeEach(() => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const base: AgentInputComposerProps = { value: '', onValueChange: vi.fn(), onSubmit: vi.fn() };
const view = (props: Partial<AgentInputComposerProps> = {}) => (
  <App>
    <AgentInputComposer {...base} {...props} />
  </App>
);

it('caps multiline mobile drafts to one visible line without losing content', () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400);
  const computedStyle = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
    if (element.tagName !== 'TEXTAREA') return computedStyle(element);
    const result = document.createElement('div').style;
    result.cssText = 'display:block; line-height:24px; padding:6px 2px; border-width:0px;';
    return result;
  });
  const value = '第一行\n第二行\n第三行';
  render(view({ value }));
  const input = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement;
  expect(input.value).toBe(value);
  expect(parseFloat(input.style.height)).toBeLessThan(60);
  expect(input.style.overflowY).toBe('auto');
  expect(screen.queryByRole('button', { name: '选择执行权限' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '输入选项' }));
  expect(screen.getByRole('button', { name: '选择执行权限' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '配置模型与执行偏好' })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('group', { name: '输入选项' }), { key: 'Escape' });
  expect(screen.queryByRole('group', { name: '输入选项' })).toBeNull();
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe(value);
});

it('keeps stop on the input row and pause/resume in expanded options during a full execution', () => {
  const pause = vi.fn(),
    resume = vi.fn(),
    stop = vi.fn();
  render(
    view({
      execution: {
        busy: true,
        pause: { visible: true, onAction: pause },
        continue: { visible: true, onAction: resume },
        stop: { onAction: stop }
      }
    })
  );
  expect(screen.queryByRole('button', { name: '暂停执行' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '输入选项' }));
  fireEvent.click(screen.getByRole('button', { name: '暂停执行' }));
  fireEvent.click(screen.getByRole('button', { name: '继续执行' }));
  expect(pause).toHaveBeenCalledOnce();
  expect(resume).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '输入选项' }));
  fireEvent.click(screen.getByRole('button', { name: '停止当前执行' }));
  expect(stop).toHaveBeenCalledOnce();
});

it('preserves single-action send/interrupt and composition guards on mobile', () => {
  const send = vi.fn(),
    stop = vi.fn();
  const { rerender } = render(
    view({
      actionLayout: 'single',
      value: '草稿',
      onSubmit: send,
      execution: { busy: true, stop: { onAction: stop } }
    })
  );
  const input = screen.getByRole('textbox', { name: '消息输入' });
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(send).not.toHaveBeenCalled();
  fireEvent.compositionEnd(input);
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
  expect(send).toHaveBeenCalledOnce();
  rerender(view({ actionLayout: 'single', execution: { busy: true, stop: { onAction: stop } } }));
  fireEvent.click(screen.getByRole('button', { name: '中断执行' }));
  expect(stop).toHaveBeenCalledOnce();
});

it('has no empty options trigger when all optional features are disabled', () => {
  render(view({ features: { extensions: false, permission: false, model: false, voice: false } }));
  expect(screen.queryByRole('button', { name: '输入选项' })).toBeNull();
  expect(screen.getByRole('button', { name: '发送消息' })).toBeTruthy();
});

it('does not add empty options for stop-only workflow debugging', () => {
  render(
    view({
      features: { extensions: false, permission: false, model: false, voice: false },
      execution: { busy: true, stop: { onAction: vi.fn() } }
    })
  );
  expect(screen.queryByRole('button', { name: '输入选项' })).toBeNull();
  expect(screen.getByRole('button', { name: '停止当前执行' })).toBeTruthy();
});
