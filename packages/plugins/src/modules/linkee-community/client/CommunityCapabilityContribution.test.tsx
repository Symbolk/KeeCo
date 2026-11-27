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
const submissionsUrl = 'https://ops.example.test/admin/publish/mine?face=personal';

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
function submit() {
  fireEvent.click(field('我已阅读并同意内容授权声明'));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '提交社区审核' }));
}

beforeEach(() => {
  vi.mocked(apiCommand).mockResolvedValue({ id: 'receipt-one', reviewStatus: 'pending' });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('starts a plugin listing from the work and submits it signed by the linked account', async () => {
  mount({ defaults, submissionsUrl });
  expect(screen.getByRole('link', { name: '查看社区投稿' }).getAttribute('href')).toBe(
    submissionsUrl
  );
  expect(field('名称').value).toBe('团队工具');
  expect(field('社区标识').value).toBe('team-tools');
  expect(field('版本').value).toBe('0.2.0');
  expect(field('摘要').value).toBe('整理团队常用的小工具');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '提交社区审核' }));
  expect(await screen.findByText('请先同意内容授权声明')).toBeTruthy();
  expect(apiCommand).not.toHaveBeenCalled();
  submit();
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
      kind: 'plugin',
      authorization: { agreed: true, statementVersion: 'v1' }
    }
  ]);
  expect((await screen.findByRole('status')).textContent).toBe(
    '提交成功，等待社区审核 · receipt-one'
  );
  const destination = new URL(
    (screen.getByRole('link', { name: '查看社区投稿' }) as HTMLAnchorElement).href
  );
  expect(destination.origin + destination.pathname).toBe(
    'https://ops.example.test/admin/publish/resource'
  );
  expect(Object.fromEntries(destination.searchParams)).toEqual({
    id: 'receipt-one',
    face: 'personal',
    returnTo: '/admin/publish/mine?face=personal'
  });
});

it('submits an agent as an agent, with the protocol an agent starts from', async () => {
  mount({ kind: 'agents', defaults: { name: '周报助手', key: 'weekly', summary: '整理本周进展' } });
  expect(field('版本').value).toBe('1.0.0');
  submit();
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
  submit();
  expect((await screen.findByRole('alert')).textContent).toBe('访问凭据已更新，请重新确认投稿。');
  expect(onError).toHaveBeenCalledOnce();
});

it('starts every opening over', async () => {
  const view = mount({ defaults });
  submit();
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

it('discards the prior account’s submission fields when the publisher changes', () => {
  const view = mount({ defaults });
  fireEvent.change(field('摘要'), { target: { value: '旧账号的未提交内容' } });
  view.rerender(
    <QueryClientProvider client={new QueryClient()}>
      <CommunityCapabilityContribution
        kind="plugins"
        publisherId="account-two"
        attribution="另一位创作者"
        open
        defaults={defaults}
        onClose={vi.fn()}
      />
    </QueryClientProvider>
  );
  expect(field('摘要').value).toBe(defaults.summary);
});
