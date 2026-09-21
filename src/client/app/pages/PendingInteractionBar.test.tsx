import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PendingInteractionBar } from './PendingInteractionBar';

afterEach(cleanup);

describe('waiting task controls', () => {
  it.each(['approval', 'input'] as const)('can stop while waiting for %s', (kind) => {
    const stop = vi.fn();
    render(<PendingInteractionBar kind={kind} interactionId="interaction-1" onStop={stop} />);
    fireEvent.click(screen.getByRole('button', { name: '停止当前执行' }));
    expect(stop).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: /定位到对应消息/ })).toBeTruthy();
  });

  it('prevents duplicate stop commands while cancellation is pending', () => {
    const stop = vi.fn();
    render(
      <PendingInteractionBar
        kind="approval"
        interactionId="interaction-1"
        onStop={stop}
        stopPending
      />
    );
    const button = screen.getByRole('button', { name: '正在停止当前执行' });
    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
    expect(stop).not.toHaveBeenCalled();
  });
});
