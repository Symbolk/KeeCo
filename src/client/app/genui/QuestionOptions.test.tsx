import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionItemView } from '../session/types';
import { HostQuestionComposer } from '../session/dsh/HostQuestionComposer';

const readAgentAttachmentBlob = vi.hoisted(() => vi.fn());
vi.mock('../../shared/api/agentAttachments', () => ({ readAgentAttachmentBlob }));

const question: SessionItemView = {
  itemId: 'question:1',
  sessionId: 'session',
  kind: 'question',
  parentItemId: null,
  revision: 1,
  throughCursor: '1',
  audience: 'members',
  payload: {
    question: '用哪套主题？',
    options: [{ label: '商务汇报', imageAttachmentId: 'preview-1' }, '极简']
  }
};

describe('DSH question image options', () => {
  beforeEach(() => {
    readAgentAttachmentBlob.mockResolvedValue(new Blob([Uint8Array.of(1)], { type: 'image/png' }));
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:theme-preview'),
      revokeObjectURL: vi.fn()
    });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows the preview beside the label and selects that label', async () => {
    const onAnswer = vi.fn();
    sessionStorage.clear();
    const view = render(<HostQuestionComposer questions={[question]} onAnswer={onAnswer} />);
    const choice = await screen.findByRole('radio', { name: '商务汇报' });
    await waitFor(() =>
      expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:theme-preview')
    );
    fireEvent.click(choice);
    expect(choice.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: '极简' }));
    fireEvent.click(screen.getByRole('button', { name: '回答' }));
    expect(onAnswer).toHaveBeenCalledWith([{ item: question, answer: '极简' }]);
    await waitFor(() =>
      expect(readAgentAttachmentBlob).toHaveBeenCalledWith(
        'preview-1',
        expect.any(AbortSignal),
        2_000_000
      )
    );
  });
});
