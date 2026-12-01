import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentRelease } from '@keeco/shared/api/types/agentLifecycle';
import { AgentConsoleReleasePanel } from './AgentConsoleReleasePanel';

afterEach(cleanup);

it('requires a reason for an authorized revocation and preserves the revoked release in history', async () => {
  const release: AgentRelease = {
    id: 'release-current',
    agentId: 'agent-1',
    revisionId: 'revision-1',
    revisionDigest: 'digest-1',
    channel: 'stable',
    audience: 'store',
    canRevoke: true,
    createdAt: '2026-11-25T08:00:00Z',
    releaseNotes: '当前发布',
    rolloutConstraints: []
  };
  const previous = { ...release, id: 'release-previous', releaseNotes: '旧版本', canRevoke: false };
  const onRevoke = vi.fn().mockResolvedValue(undefined);
  const queryClient = new QueryClient();
  const view = (current: AgentRelease) => (
    <QueryClientProvider client={queryClient}>
      <App>
        <AgentConsoleReleasePanel releases={[current, previous]} onRevoke={onRevoke} />
      </App>
    </QueryClientProvider>
  );
  const { rerender } = render(view(release));
  fireEvent.click(screen.getByRole('button', { name: '撤销发布' }));
  const dialog = await screen.findByRole('dialog', { name: '撤销智能体发布？' });
  const confirm = within(dialog).getByRole('button', { name: '撤销发布' });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(within(dialog).getByLabelText('撤销原因'), {
    target: { value: ' 归档旧配置 ' }
  });
  await act(async () => fireEvent.click(confirm));
  expect(onRevoke).toHaveBeenCalledExactlyOnceWith(release.id, '归档旧配置');
  rerender(
    view({
      ...release,
      canRevoke: false,
      revokedAt: '2026-11-26T08:00:00Z',
      revocationReasonCode: '归档旧配置'
    })
  );
  const row = screen.getByText('当前发布').closest('[role="row"]') as HTMLElement;
  expect(within(row).getByText('已撤销')).toBeTruthy();
  expect(within(row).getByText(/归档旧配置/)).toBeTruthy();
  await waitFor(() =>
    expect(within(screen.getByRole('table')).queryByRole('button', { name: '撤销发布' })).toBeNull()
  );
});
