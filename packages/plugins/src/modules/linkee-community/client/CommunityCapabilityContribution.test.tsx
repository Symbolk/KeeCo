import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiCommand } from '@keeco/shared/api/client';
import { CommunityCapabilityContribution } from './CommunityCapabilityContribution';

vi.mock('@keeco/shared/api/client', () => ({ apiCommand: vi.fn() }));

const defaults = {
  name: '团队工具',
  key: 'team-tools',
  version: '0.2.0',
  summary: '整理团队常用的小工具',
  protocol: 'native' as const
};

function mount(props: Partial<Parameters<typeof CommunityCapabilityContribution>[0]> = {}) {
  const onClose = vi.fn();
  const onError = vi.fn();
  const view = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      <CommunityCapabilityContribution
        kind="plugins"
        publisherId="account-one"
        attribution="周鹏"
        open
        onClose={onClose}
        onError={onError}
        {...props}
      />
    </QueryClientProvider>
  );
  return { onClose, onError, ...view };
}
const field = (label: string) =>
  within(screen.getByRole('dialog')).getByLabelText(label) as HTMLInputElement;

beforeEach(() => {
  vi.mocked(apiCommand).mockResolvedValue({ id: 'receipt-one', reviewStatus: 'pending' });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('starts a plugin listing from the work and submits it signed by the linked account', async () => {
  mount({ defaults });
  expect(field('名称').value).toBe('团队工具');
  expect(field('社区标识').value).toBe('team-tools');
  expect(field('版本').value).toBe('0.2.0');
  expect(field('摘要').value).toBe('整理团队常用的小工具');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '提交社区审核' }));
  await waitFor(() => expect(apiCommand).toHaveBeenCalledOnce());
  expect(vi.mocked(apiCommand).mock.calls[0]).toEqual([
    '/api/v1/linkee-community/contributions',
    {
      name: '团队工具',
      key: 'team-tools',
      version: '0.2.0',
      protocol: 'native',
      summary: '整理团队常用的小工具',
      description: undefined,
      expectedPublisherId: 'account-one',
      kind: 'plugin'
    }
  ]);
  expect((await screen.findByRole('status')).textContent).toBe(
    '提交成功，等待社区审核 · receipt-one'
  );
});

it('submits an agent as an agent, with the protocol an agent starts from', async () => {
  mount({ kind: 'agents', defaults: { name: '周报助手', key: 'weekly', summary: '整理本周进展' } });
  expect(field('版本').value).toBe('1.0.0');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '提交社区审核' }));
  await waitFor(() => expect(apiCommand).toHaveBeenCalledOnce());
  expect(vi.mocked(apiCommand).mock.calls[0]![1]).toMatchObject({
    protocol: 'agent',
    kind: 'agent',
    name: '周报助手'
  });
});

it('shows what the community refused and tells the page the connection may have changed', async () => {
  vi.mocked(apiCommand).mockRejectedValue(new Error('访问凭据已更新，请重新确认投稿。'));
  const { onError } = mount({ defaults });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '提交社区审核' }));
  expect((await screen.findByRole('alert')).textContent).toBe('访问凭据已更新，请重新确认投稿。');
  expect(onError).toHaveBeenCalledOnce();
});

it('starts every opening over', async () => {
  const view = mount({ defaults });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '提交社区审核' }));
  await screen.findByRole('status');
  view.rerender(
    <QueryClientProvider client={new QueryClient()}>
      <CommunityCapabilityContribution
        kind="plugins"
        publisherId="account-one"
        attribution="周鹏"
        open={false}
        onClose={vi.fn()}
      />
    </QueryClientProvider>
  );
  view.rerender(
    <QueryClientProvider client={new QueryClient()}>
      <CommunityCapabilityContribution
        kind="plugins"
        publisherId="account-one"
        attribution="周鹏"
        open
        onClose={vi.fn()}
        defaults={defaults}
      />
    </QueryClientProvider>
  );
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  expect(field('名称').value).toBe('团队工具');
});
