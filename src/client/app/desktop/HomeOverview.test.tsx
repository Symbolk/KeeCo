import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { HomeOverview } from './HomeOverview';
import type { SessionItemView, SessionSummary } from '../session/types';
const mocks = vi.hoisted(() => ({ items: vi.fn(), detail: vi.fn(), description: vi.fn() }));
vi.mock('@keeco/shared/api', () => ({ apiQuery: mocks.detail }));
vi.mock('../session/sessionApi', () => ({
  getSessionItems: mocks.items,
  describeSessionResource: mocks.description
}));
vi.mock('../session/ArtifactPreview', () => ({
  ArtifactIcon: () => null,
  ArtifactPreview: () => <article>文档真实预览</article>
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});
const session: SessionSummary = {
  id: 'session-one',
  title: '把产品讲清楚',
  lifecycle: 'open',
  revision: 1,
  mainRunId: null,
  createdAt: '2026-10-16T00:00:00Z',
  updatedAt: '2026-10-16T06:20:00Z'
};
const other = { ...session, id: 'session-two', title: '阅读与随想' };
const row = (kind: SessionItemView['kind'], payload: unknown, seq = 1): SessionItemView => ({
  kind,
  payload,
  itemId: `item-${seq}`,
  sessionId: session.id,
  parentItemId: null,
  revision: 1,
  throughCursor: String(seq),
  audience: 'members'
});
beforeEach(() => {
  mocks.detail.mockReset().mockResolvedValue({ session: { stopEpoch: 0 } });
  mocks.description.mockReset().mockResolvedValue({
    name: '产品介绍.md',
    documentVersion: 3,
    mediaType: 'text/markdown',
    contentLength: 100
  });
  mocks.items.mockReset().mockImplementation(async (id: string) => ({
    items:
      id === session.id
        ? [
            row('question', { question: '先给谁看？', status: 'open' }),
            row('artifact_version', { resourceId: 'doc', versionRef: 'v3' }, 2)
          ]
        : [row('user_message', { text: '聊聊昨天读的那本书' })]
  }));
});
function setup(sessions: SessionSummary[] = [session, other]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <HomeOverview
          sessions={sessions}
          signedIn
          loading={false}
          error={false}
          identity="account:scope"
          onRetry={() => {}}
          composer={<textarea aria-label="原有输入框" />}
          onStartIdea={() => {}}
          onChooseFiles={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
describe('home start with real query lifecycle', () => {
  it('starts with real actions and the existing composer, without requiring history', () => {
    setup([]);
    expect(screen.getByRole('heading', { name: '从一个想法开始' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /理清一个想法/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /读懂一份资料/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /也可以，只是聊聊/ }).getAttribute('href')).toBe(
      '/session/heart-to-heart'
    );
    expect(screen.getByRole('textbox', { name: '原有输入框' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: '接着上次' })).toBeNull();
    expect(screen.queryByText('最近的成果')).toBeNull();
    expect(mocks.items).not.toHaveBeenCalled();
  });
  it('adds recent context without replacing or remounting the start area and composer', async () => {
    setup();
    const input = screen.getByRole('textbox', { name: '原有输入框' });
    fireEvent.change(input, { target: { value: '还没写完的想法' } });
    await screen.findByText('先给谁看？');
    expect(screen.getByRole('heading', { name: '从一个想法开始' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '原有输入框' })).toBe(input);
    expect((input as HTMLTextAreaElement).value).toBe('还没写完的想法');
    const recent = within(screen.getByRole('region', { name: '接着上次' }));
    expect(recent.getByRole('link', { name: '查看成果' }).getAttribute('href')).toBe(
      '/session/session-one?highlightResource=doc&highlightVersion=v3'
    );
    expect(recent.getByText('等你回应')).toBeTruthy();
  });
  it('renders ready context without blocking the start area on a slow older session', async () => {
    mocks.items.mockImplementation((id: string) =>
      id === session.id
        ? Promise.resolve({
            items: [row('artifact_version', { resourceId: 'doc', versionRef: 'v3' })]
          })
        : new Promise(() => {})
    );
    setup();
    expect(await screen.findByText('1 份成果留在这里，可以接着看')).toBeTruthy();
    expect(screen.getAllByText('正在同步最近的事…')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /理清一个想法/ })).toBeTruthy();
  });
  it('keeps the same start layout for empty historical sessions', async () => {
    mocks.items.mockResolvedValue({ items: [] });
    setup(
      Array.from({ length: 12 }, (_, index) => ({
        ...session,
        id: `empty-${index}`,
        title: '未命名会话'
      }))
    );
    await waitFor(() => expect(screen.queryByText('正在同步最近的事…')).toBeNull());
    expect(screen.queryByRole('region', { name: '接着上次' })).toBeNull();
    expect(screen.queryByText('未命名会话')).toBeNull();
    expect(screen.getByRole('heading', { name: '从一个想法开始' })).toBeTruthy();
    expect(mocks.items).toHaveBeenCalledTimes(6);
  });
  it('keeps starting actions available when history fails and supports retry', async () => {
    mocks.items.mockRejectedValue(new Error('unavailable'));
    setup([session]);
    await screen.findByText('最近的事暂时未能加载，你仍可以从这里开始。');
    expect(screen.getByRole('button', { name: /读懂一份资料/ })).toBeTruthy();
    mocks.items.mockResolvedValue({ items: [row('question', { question: '先给谁看？' })] });
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await screen.findByText('先给谁看？');
  });
});
