import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentComposer,
  AgentComposerAction,
  AgentComposerControl,
  AgentComposerInput,
  AgentComposerStatus,
  AgentComposerToolbar
} from './AgentComposer';

describe('AgentComposer', () => {
  afterEach(cleanup);

  it('exposes a controlled input and submits with Enter', () => {
    const onSubmit = vi.fn();
    const onValueChange = vi.fn();

    render(
      <AgentComposer ariaLabel="能力输入">
        <AgentComposerInput
          inputAriaLabel="能力描述"
          value="整理合同"
          onSubmit={onSubmit}
          onValueChange={onValueChange}
        />
        <AgentComposerToolbar
          start={
            <>
              <span>附件</span>
              <AgentComposerControl aria-label="选择模型" label="qwen" meta="标准" />
            </>
          }
          end={<AgentComposerAction aria-label="提交">↑</AgentComposerAction>}
        />
        <AgentComposerStatus label="已连接" />
      </AgentComposer>
    );

    const input = screen.getByRole('textbox', { name: '能力描述' });
    expect(input.closest('[data-agent-composer]')).toBeTruthy();
    fireEvent.change(input, { target: { value: '整理两份合同' } });
    expect(onValueChange).toHaveBeenCalledWith('整理两份合同');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByText('附件')).toBeTruthy();
    expect(screen.getByRole('button', { name: '选择模型' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '已连接' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '提交' })).toBeTruthy();
  });

  it('keeps Shift+Enter for line breaks and respects host keyboard handling', () => {
    const onSubmit = vi.fn();
    const onKeyDown = vi.fn((event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && !event.shiftKey) event.preventDefault();
    });

    render(
      <AgentComposer>
        <AgentComposerInput
          value="继续"
          onSubmit={onSubmit}
          onValueChange={() => undefined}
          onKeyDown={onKeyDown}
        />
      </AgentComposer>
    );

    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onKeyDown).toHaveBeenCalledTimes(2);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
