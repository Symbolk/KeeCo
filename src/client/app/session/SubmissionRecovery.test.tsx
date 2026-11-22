/** Prepared for unified US14 verification. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  submit: vi.fn(),
  draft: vi.fn(),
  navigate: vi.fn()
}));
vi.mock('./sessionApi', () => ({
  getSessionSubmissionStatus: mocks.status,
  submitSessionInput: mocks.submit,
  createSessionDraft: mocks.draft
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
import SubmissionRecovery from './SubmissionRecovery';

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.clearAllMocks();
});
function persist(key: string, text: string) {
  window.sessionStorage.setItem(
    `keeco.session.submission.${key}`,
    JSON.stringify({
      token: 'server-issued-submission-token',
      body: JSON.stringify({
        kind: 'advance',
        text,
        attachmentVersionIds: ['original-version'],
        executionOptions: {
          approvalMode: 'on_demand',
          thinkingEffort: 'standard',
          speedPreference: 'balanced',
          modelParameters: {}
        }
      })
    })
  );
}

describe('submission recovery after reload', () => {
  it('keeps a partially configured goal pending even when its session already exists', async () => {
    persist('pending-with-session:new', '继续之前的目标');
    mocks.status.mockResolvedValueOnce({ status: 'pending', sessionId: 'partially-created' });
    const confirmed = vi.fn();
    render(
      <SubmissionRecovery
        submissionKey="pending-with-session:new"
        busy={false}
        onConfirmed={confirmed}
        onAccepted={vi.fn()}
      />
    );
    await waitFor(() => expect(mocks.status).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: '打开会话' })).toBeNull();
    expect(confirmed).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it('only reads on mount and opens an accepted Session without another submit', async () => {
    persist('reload-accepted:new', '原内容');
    mocks.status.mockResolvedValueOnce({ status: 'accepted', sessionId: 'session-confirmed' });
    const accepted = vi.fn();
    render(
      <SubmissionRecovery submissionKey="reload-accepted:new" busy={false} onAccepted={accepted} />
    );
    await screen.findByRole('button', { name: '打开会话' });
    expect(mocks.submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '打开会话' }));
    expect(accepted).toHaveBeenCalledWith('session-confirmed', '原内容');
    expect(mocks.navigate).toHaveBeenCalledWith('/session/session-confirmed');
  });

  it('retries the persisted body once, including its original attachment versions', async () => {
    persist('reload-pending:new', '原请求');
    mocks.status.mockResolvedValueOnce({ status: 'pending' });
    let resolve!: (value: { sessionId: string; inputId: string }) => void;
    mocks.submit.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    render(
      <SubmissionRecovery submissionKey="reload-pending:new" busy={false} onAccepted={vi.fn()} />
    );
    const button = await screen.findByRole('button', { name: '重试原请求' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(1));
    expect(mocks.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: '原请求',
        submissionToken: 'server-issued-submission-token',
        attachmentVersionIds: ['original-version']
      })
    );
    expect(mocks.draft).not.toHaveBeenCalled();
    resolve({ sessionId: 'recovered', inputId: 'input-confirmed' });
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/session/recovered'));
  });
});
