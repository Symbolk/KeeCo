import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { HomeOverview } from './HomeOverview';
const api = vi.hoisted(() => ({
  get: vi.fn(),
  command: vi.fn(),
  sessions: vi.fn(),
  pending: vi.fn()
}));
vi.mock('@keeco/shared/api', async (original) => ({
  ...(await original<typeof import('@keeco/shared/api')>()),
  apiGet: api.get,
  apiCommand: api.command
}));
vi.mock('@keeco/shared/api/client', async (original) => ({
  ...(await original<typeof import('@keeco/shared/api/client')>()),
  apiGet: api.get,
  apiCommand: api.command
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: 'user', accountId: 'account' } })
}));
vi.mock('../session/sessionApi', () => ({ listSessions: api.sessions }));
vi.mock('./homeDashboardData', async (original) => ({
  ...(await original<typeof import('./homeDashboardData')>()),
  loadHomeTodos: api.pending
}));
let client: QueryClient;
function setup(entry = '/', props: { compact?: boolean; active?: boolean } = {}) {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <HomeOverview {...props} composer={<textarea aria-label="原有输入框" />} />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  api.sessions.mockResolvedValue({ sessions: [] });
  api.get.mockImplementation((path: string) =>
    path.includes('meeting-research')
      ? Promise.resolve({ items: [] })
      : Promise.resolve(
          path.includes('personal-todos') ? { todos: [] } : { sources: [], events: [] }
        )
  );
  api.pending.mockResolvedValue({ todos: [], failed: 0, truncated: false });
});
it('automatically reads older todos instead of stopping at the first page', async () => {
  api.pending.mockResolvedValueOnce({ todos: [], failed: 0, nextCursor: 'older' });
  api.pending.mockResolvedValueOnce({
    todos: [{ itemId: 'q', sessionId: 's', title: '较早的待答复', kind: 'question' }],
    failed: 0
  });
  setup('/?homeTab=todos');
  expect(screen.queryByText('暂时没有需要你处理的事项')).toBeNull();
  expect(await screen.findByRole('article', { name: '较早的待答复' })).toBeTruthy();
});
it('restores date selection, avoids duplicate undated events, and navigates seven-day ranges', async () => {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2, 12);
  const later = new Date(next);
  later.setDate(later.getDate() + 7);
  const key = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const base = { sourceId: 's', status: 'scheduled', evidence: 'calendar' };
  api.get.mockImplementation(async (path: string) =>
    path.includes('meeting-research')
      ? Promise.resolve({ items: [] })
      : path.endsWith('/meeting-agenda')
        ? {
            sources: [{ id: 's', provider: 'feishu', enabled: true, connection: 'connected' }],
            events: [
              {
                ...base,
                id: 'a',
                externalId: 'a',
                title: '本周会议',
                startsAt: next.toISOString()
              },
              {
                ...base,
                id: 'b',
                externalId: 'b',
                title: '下周会议',
                startsAt: later.toISOString()
              },
              { ...base, id: 'c', externalId: 'c', title: '时间待定会议' }
            ]
          }
        : path.includes('personal-todos')
          ? { todos: [] }
          : {}
  );
  setup(`/?homeTab=agenda&homeDay=${key(next)}`);
  await screen.findByRole('article', { name: '本周会议' });
  expect(screen.getAllByRole('article', { name: '时间待定会议' })).toHaveLength(1);
  expect(screen.queryByRole('article', { name: '下周会议' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '后7天' }));
  await screen.findByRole('article', { name: '下周会议' });
  expect(screen.queryByRole('article', { name: '本周会议' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '今天' }));
  await screen.findByRole('article', { name: '本周会议' });
  // Calendar selection never hides the independent attention column.
  expect(screen.getByRole('region', { name: /等你处理/ })).toBeTruthy();
});
afterEach(() => {
  cleanup();
  client?.clear();
});
it('shows shared source cards and opens the client directly from home while preserving the composer', async () => {
  const event = {
    id: 'event',
    sourceId: 'source',
    externalId: 'external',
    title: '首页会议',
    startsAt: new Date(Date.now() + 3600000).toISOString(),
    endsAt: new Date(Date.now() + 7200000).toISOString(),
    joinUrl: 'https://meeting.tencent.com/s/example',
    status: 'scheduled',
    evidence: 'calendar'
  };
  api.get.mockImplementation(async (path: string) =>
    path.includes('meeting-research')
      ? Promise.resolve({ items: [] })
      : path.endsWith('/meeting-agenda')
        ? {
            sources: [
              { id: 'source', provider: 'tencent-meeting', enabled: true, connection: 'connected' }
            ],
            events: [event]
          }
        : path.endsWith('/capability')
          ? { nativeLaunch: true, available: true }
          : path.includes('personal-todos')
            ? { todos: [] }
            : { agents: [] }
  );
  api.command.mockResolvedValue({ event, launch: { requested: true, target: 'client' } });
  const popup = vi.spyOn(window, 'open').mockReturnValue(null);
  setup();
  const card = await screen.findByRole('article', { name: '首页会议' });
  expect(within(card).getByText('腾讯会议')).toBeTruthy();
  expect(within(card).getByRole('link', { name: '首页会议' }).getAttribute('href')).toBe(
    '/session/agenda?event=event'
  );
  const composer = screen.getByRole('textbox', { name: '原有输入框' }) as HTMLTextAreaElement;
  fireEvent.change(composer, { target: { value: '未发送草稿' } });
  await waitFor(() =>
    expect(within(card).getByRole('button', { name: '打开会议' }).hasAttribute('disabled')).toBe(
      false
    )
  );
  fireEvent.click(within(card).getByRole('button', { name: '打开会议' }));
  expect(api.command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '仅打开会议' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
    action: 'open-meeting',
    eventId: 'event'
  });
  expect(popup).not.toHaveBeenCalled();
  expect(composer.value).toBe('未发送草稿');
  popup.mockRestore();
});
it('opens real conversation targets while keeping the composer on refresh', async () => {
  api.pending.mockResolvedValue({
    todos: [
      {
        itemId: 'question',
        sessionId: 'session',
        sessionTitle: '发布检查',
        kind: 'question',
        title: '是否发布？'
      }
    ],
    failed: 0
  });
  setup();

  expect((await screen.findByRole('link', { name: /来源：发布检查/ })).getAttribute('href')).toBe(
    '/session/session?highlightItem=question'
  );
  const composer = screen.getByRole('textbox', { name: '原有输入框' }) as HTMLTextAreaElement;
  fireEvent.change(composer, { target: { value: '未发送的想法' } });
  window.dispatchEvent(new Event('keeco-session-metadata-changed'));
  await waitFor(() =>
    expect(api.get.mock.calls.filter(([path]) => path === '/api/v1/running-agents')).toHaveLength(2)
  );
  expect(screen.getByRole('textbox', { name: '原有输入框' })).toBe(composer);
  expect(composer.value).toBe('未发送的想法');
});
it('keeps failed creation text and its idempotency key, then completes and restores the saved task', async () => {
  api.command.mockRejectedValueOnce(new Error('保存失败')).mockResolvedValueOnce({
    todo: { id: 'todo', title: '准备周会', completed: false, revision: 1 }
  });
  setup();
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: '新建' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '新增待办' }));
  const input = screen.getByRole('textbox', { name: '新增待办' }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: '准备周会' } });
  fireEvent.click(screen.getByRole('button', { name: '添加' }));
  await screen.findByText('保存失败');
  expect(input.value).toBe('准备周会');
  fireEvent.click(screen.getByRole('button', { name: '添加' }));
  const checkbox = await screen.findByRole('checkbox', { name: '准备周会' });
  expect(api.command.mock.calls[0]![1].commandKey).toBe(api.command.mock.calls[1]![1].commandKey);
  api.command.mockResolvedValueOnce({
    todo: { id: 'todo', title: '准备周会', completed: true, revision: 2 }
  });
  fireEvent.click(checkbox);
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: '准备周会' })).toBeNull());
  fireEvent.click(screen.getByRole('checkbox', { name: '显示已完成' }));
  await screen.findByRole('checkbox', { name: '准备周会' });
  api.command.mockResolvedValueOnce({
    todo: { id: 'todo', title: '准备周会', completed: false, revision: 3 }
  });
  fireEvent.click(screen.getByRole('checkbox', { name: '准备周会' }));
  await waitFor(() =>
    expect(
      within(screen.getByRole('list', { name: '手动待办' })).getByText('准备周会')
    ).toBeTruthy()
  );
});
it('keeps independent sections usable when agenda fails and retries it', async () => {
  let fail = true;
  api.get.mockImplementation((path: string) =>
    path.includes('meeting-research')
      ? Promise.resolve({ items: [] })
      : path.includes('personal-todos')
        ? Promise.resolve({ todos: [] })
        : fail
          ? Promise.reject(new Error('offline'))
          : Promise.resolve({ sources: [], events: [] })
  );
  setup();
  await screen.findByText('日程读取失败');
  expect(screen.getByRole('button', { name: '新建' })).toBeTruthy();
  fail = false;
  fireEvent.click(
    within(screen.getByText('日程读取失败').closest('p')!).getByRole('button', { name: '重试' })
  );
  await waitFor(() => expect(screen.queryByText('日程读取失败')).toBeNull());
});
it('keeps the draft and restores focus when closing live processing records', async () => {
  const fallback = api.get.getMockImplementation()!;
  api.get.mockImplementation((path: string) =>
    path.endsWith('/running-agents')
      ? Promise.resolve({
          agents: [
            {
              key: 'keeco',
              name: 'KeeCo',
              taskCount: 1,
              scope: 'keeco',
              sessions: [{ sessionId: 'active', title: '正在处理的会话', taskCount: 1 }]
            }
          ],
          originalApps: []
        })
      : fallback(path)
  );
  setup();
  const draft = screen.getByRole('textbox', { name: '原有输入框' }) as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: '保留草稿' } });
  const trigger = await screen.findByRole('button', { name: '查看进度' });
  fireEvent.click(trigger);
  const records = await screen.findByRole('dialog', { name: '处理记录' });
  const link = within(records).getByRole('link', { name: '正在处理的会话' });
  expect(link.getAttribute('href')).toBe('/session/active');
  link.focus();
  fireEvent.keyDown(link, { key: 'Escape', keyCode: 27 });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(draft.value).toBe('保留草稿');
});
it('keeps attention independent of agenda failures and shows stale source recovery', async () => {
  const fallback = api.get.getMockImplementation()!;
  api.get.mockImplementation((path: string) =>
    path.endsWith('/meeting-agenda')
      ? Promise.resolve({
          events: [],
          sources: [
            {
              id: 'source',
              provider: 'feishu',
              label: '飞书日历',
              enabled: true,
              connection: 'error',
              syncError: '授权已过期',
              lastSyncedAt: new Date().toISOString()
            }
          ]
        })
      : fallback(path)
  );
  setup();
  expect(await screen.findByText(/授权已过期/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新连接' })).toBeTruthy();
  expect(await screen.findByText('暂时没有需要你处理的事项')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '首页' })).toBeNull();
});

it('puts actionable tasks before the agenda in compact reading and keyboard order', async () => {
  api.pending.mockResolvedValue({
    todos: [{ itemId: 'q', sessionId: 's', title: '待答复问题', kind: 'question' }],
    failed: 0
  });
  const { container } = setup('/', { compact: true });
  await screen.findByRole('article', { name: '待答复问题' });
  const attention = container.querySelector('.home-attention')!;
  const agenda = container.querySelector('.home-planner')!;
  expect(attention.compareDocumentPosition(agenda) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getAllByLabelText('原有输入框')).toHaveLength(1);
});

it('does not request hidden home data while search or another device is selected', () => {
  setup('/', { compact: true, active: false });
  expect(api.get).not.toHaveBeenCalled();
  expect(api.pending).not.toHaveBeenCalled();
});
