/**
 * G3 分支采纳 — ForkPane surface behavior: lineage list, role-shaped adoption
 * gesture, idempotent-server retry semantics, and open-branch navigation.
 * WRITTEN, NOT RUN — executed in the unified verification phase (US14).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ForkPane from './ForkPane';

const api = vi.hoisted(() => ({
  createSessionDraft: vi.fn(),
  forkSession: vi.fn(),
  listSessionSnapshots: vi.fn(),
  listSessionBranches: vi.fn(),
  adoptSessionBranch: vi.fn()
}));
vi.mock('./sessionApi', () => api);
vi.mock('@tlaic/shared/auth', () => ({
  useAuth: () => ({ user: { id: 'user', tenantId: 'tenant' }, status: 'authenticated' })
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  window.sessionStorage.clear();
});

const branch = (sessionId: string, title: string) => ({
  sessionId,
  title,
  lifecycle: 'open',
  throughSeq: 4,
  updatedAt: '2026-10-01T00:00:00Z'
});

describe('ForkPane branch adoption (G3)', () => {
  it('lists lineage and adopts through the source-session route once per gesture', async () => {
    api.listSessionSnapshots.mockResolvedValue({ snapshots: [] });
    api.listSessionBranches.mockResolvedValue({ branches: [branch('fork-1', '重写引言')] });
    api.adoptSessionBranch.mockResolvedValue({ outcome: 'adopted', forkSessionId: 'fork-1' });
    const onOpen = vi.fn();
    render(
      <ForkPane
        sessionId="session-1"
        throughSeq={6}
        onCreated={vi.fn()}
        onOpen={onOpen}
        role="editor"
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: '重写引言' }));
    expect(onOpen).toHaveBeenCalledWith('fork-1');
    fireEvent.click(screen.getByRole('button', { name: '采纳' }));
    await screen.findByText('已采纳');
    expect(api.adoptSessionBranch).toHaveBeenCalledTimes(1);
    expect(api.adoptSessionBranch).toHaveBeenCalledWith('session-1', 'fork-1');
    // The adopted gesture is spent: the branch stays (adoption copies
    // nothing), but a second adoption offer does not re-appear.
    expect(screen.queryByRole('button', { name: '采纳' })).toBeNull();
  });

  it('offers no adoption gesture without the right role — the server gate is the authority', async () => {
    api.listSessionSnapshots.mockResolvedValue({ snapshots: [] });
    api.listSessionBranches.mockResolvedValue({ branches: [branch('fork-1', '重写引言')] });
    render(
      <ForkPane sessionId="session-1" throughSeq={6} onCreated={vi.fn()} role="viewer" />
    );
    // Without an onOpen handler the branch title is plain text — the lineage
    // still loads for a viewer, only the adoption gesture is absent.
    await screen.findByText('重写引言');
    expect(screen.queryByRole('button', { name: '采纳' })).toBeNull();
    expect(api.adoptSessionBranch).not.toHaveBeenCalled();
  });

  it('a failed adoption keeps the gesture honest: error surfaces, retry re-issues', async () => {
    api.listSessionSnapshots.mockResolvedValue({ snapshots: [] });
    api.listSessionBranches.mockResolvedValue({ branches: [branch('fork-1', '重写引言')] });
    api.adoptSessionBranch
      .mockRejectedValueOnce(new Error('网络中断'))
      .mockResolvedValueOnce({ outcome: 'adopted', forkSessionId: 'fork-1' });
    render(
      <ForkPane sessionId="session-1" throughSeq={6} onCreated={vi.fn()} role="owner" />
    );
    fireEvent.click(await screen.findByRole('button', { name: '采纳' }));
    await screen.findByText('网络中断');
    // No adopted marker was minted client-side.
    expect(screen.queryByText('已采纳')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '采纳' }));
    await screen.findByText('已采纳');
    expect(api.adoptSessionBranch).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '采纳' })).toBeNull()
    );
  });

  it('a lineage read failure never blocks the creation pane', async () => {
    api.listSessionSnapshots.mockResolvedValue({ snapshots: [] });
    api.listSessionBranches.mockRejectedValue(new Error('offline'));
    render(
      <ForkPane sessionId="session-1" throughSeq={6} onCreated={vi.fn()} role="owner" />
    );
    await screen.findByRole('button', { name: '建立分支' });
    expect(screen.queryByRole('button', { name: '采纳' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
