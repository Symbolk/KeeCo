import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CollaborationInputFeedback } from './CollaborationInputFeedback';

afterEach(cleanup);

it('confirms accepted input only while the same task is processing', () => {
  const userInputs = [
    {
      id: 'host-input-answer:host-input-existing',
      content: '我还没有资料',
      source: 'form' as const,
      createdAt: '2026-09-08T06:04:51Z'
    }
  ];
  const { rerender } = render(<CollaborationInputFeedback run={{ status: 'running' }} />);
  expect(screen.queryByRole('status')).toBeNull();
  rerender(<CollaborationInputFeedback run={{ status: 'running', userInputs }} />);
  expect(screen.getByRole('status').textContent).toBe('回复已收到，正在继续处理…');
  for (const status of ['failed', 'succeeded', 'waiting_input', 'paused'] as const) {
    rerender(<CollaborationInputFeedback run={{ status, userInputs }} />);
    expect(screen.queryByRole('status')).toBeNull();
  }
});
