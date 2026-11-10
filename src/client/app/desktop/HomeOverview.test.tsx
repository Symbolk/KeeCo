import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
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
  expect(screen.queryByRole('article', { name: '下周会议' })).toBeNull();
  expect(screen.queryByRole('article', { name: '本周会议' })).toBeNull();
  const dayLabel = next.toLocaleDateString(interfaceLocale(), { month: 'long', day: 'numeric' });
  // On a weekend, the restored date two days ahead belongs to the next calendar week.
  if (!screen.queryByRole('button', { name: new RegExp(dayLabel) }))
    fireEvent.click(screen.getByRole('button', { name: '后7天' }));
  fireEvent.click(screen.getByRole('button', { name: new RegExp(dayLabel) }));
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
  setup('/?homeDone=1');
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: '新增待办' }));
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
  fireEvent.click(screen.getByRole('button', { name: '全部待办' }));
  const history = await screen.findByRole('dialog', { name: '全部待办' });
  await within(history).findByRole('checkbox', { name: '准备周会' });
  api.command.mockResolvedValueOnce({
    todo: { id: 'todo', title: '准备周会', completed: false, revision: 3 }
  });
  fireEvent.click(within(history).getByRole('checkbox', { name: '准备周会' }));
  await waitFor(() =>
    expect(
      (within(history).getByRole('checkbox', { name: '准备周会' }) as HTMLInputElement).checked
    ).toBe(false)
  );
  fireEvent.keyDown(history, { key: 'Escape', keyCode: 27 });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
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
  expect(screen.getByRole('button', { name: '新增待办' })).toBeTruthy();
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
  const trigger = await screen.findByRole('button', { name: '查看任务' });
  fireEvent.click(trigger);
  const records = await screen.findByRole('dialog', { name: '运行中' });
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
  expect((await screen.findByRole('link', { name: '全部日程' })).getAttribute('href')).toBe(
    '/session/agenda'
  );
  expect(screen.getByText('授权已过期')).toBeTruthy();
  expect(screen.getByRole('link', { name: '处理日历来源' }).getAttribute('href')).toBe(
    '/session/agenda?tab=sources'
  );
  expect(screen.queryByText('这两天没有日程')).toBeNull();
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

it('recovers a failed attention read on the home page without losing a manual task or draft', async () => {
  const fallback = api.get.getMockImplementation()!;
  api.get.mockImplementation((path: string) =>
    path.includes('personal-todos')
      ? Promise.resolve({
          todos: [{ id: 'manual', title: '已保存的待办', completed: false, revision: 1 }]
        })
      : fallback(path)
  );
  api.pending
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ todos: [], failed: 0 });
  setup();
  const warning = await screen.findByText('待处理事项加载失败');
  expect(screen.getByRole('checkbox', { name: '已保存的待办' })).toBeTruthy();
  const draft = screen.getByRole('textbox', { name: '原有输入框' }) as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: '待发送内容' } });
  fireEvent.click(within(warning.closest('p')!).getByRole('button', { name: '重试' }));
  await waitFor(() => expect(screen.queryByText('待处理事项加载失败')).toBeNull());
  expect(draft.value).toBe('待发送内容');
  expect(screen.getByRole('checkbox', { name: '已保存的待办' })).toBeTruthy();
});

it('provides separate reading and creation entries and returns focus from the history drawer', async () => {
  setup();
  await screen.findByText('暂无日程');
  const schedule = screen.getByRole('region', { name: '今天的安排' });
  expect(within(schedule).getByRole('button', { name: '文本生成日程' })).toBeTruthy();
  expect(within(schedule).getByRole('button', { name: '添加飞书日历' })).toBeTruthy();
  const trigger = screen.getByRole('button', { name: '全部待办' });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name: '全部待办' });
  fireEvent.keyDown(dialog, { key: 'Escape', keyCode: 27 });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it('retries incomplete attention without scan progress or a false empty state', async () => {
  api.pending.mockResolvedValueOnce({ todos: [], failed: 1 }).mockResolvedValue({
    todos: [{ itemId: 'q', sessionId: 's', title: '恢复后的问题', kind: 'question' }],
    failed: 0
  });
  setup('/?homeDone=1');
  await waitFor(() => expect(api.pending).toHaveBeenCalled());
  const warning = await screen.findByText('部分待处理事项未能加载');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('暂时没有需要你处理的事项')).toBeNull();
  expect(screen.queryByRole('checkbox', { name: '显示已完成' })).toBeNull();
  expect(screen.queryByRole('button', { name: '查看进度' })).toBeNull();
  const draft = screen.getByRole('textbox', { name: '原有输入框' }) as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: '保留草稿' } });
  fireEvent.click(within(warning.closest('p')!).getByRole('button', { name: '重试' }));
  await screen.findByRole('article', { name: '恢复后的问题' });
  expect(screen.queryByText('部分待处理事项未能加载')).toBeNull();
  expect(draft.value).toBe('保留草稿');
});

it('opens the real todos drawer from a refreshable URL and creates there', async () => {
  setup('/?homeView=todos&homeDate=2026-12-01');
  const dialog = await screen.findByRole('dialog', { name: '全部待办' });
  expect(within(dialog).getByRole('textbox', { name: '新增待办' })).toBeTruthy();
});
it('keeps the original create intent after a lost response and changed title', async () => {
  api.command.mockRejectedValueOnce(new Error('结果未知'));
  setup();
  fireEvent.click(screen.getByRole('button', { name: '新增待办' }));
  const input = screen.getByRole('textbox', { name: '新增待办' });
  fireEvent.change(input, { target: { value: '原始待办' } });
  fireEvent.click(screen.getByRole('button', { name: '添加' }));
  await screen.findByText('结果未知');
  fireEvent.change(input, { target: { value: '修改后的待办' } });
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect((input as HTMLInputElement).value).toBe('修改后的待办');
  fireEvent.click(screen.getByRole('button', { name: '添加' }));
  await screen.findByText('上次新增结果尚未确认，请先重试原内容或明确另建待办。');
  expect(api.command).toHaveBeenCalledTimes(1);
  api.command.mockResolvedValueOnce({
    todo: { id: 'resolved-todo', title: '原始待办', completed: false, revision: 1 }
  });
  fireEvent.click(screen.getByRole('button', { name: '重试原内容' }));
  await waitFor(() => expect(api.command).toHaveBeenCalledTimes(2));
  expect(api.command.mock.calls[1]![1]).toEqual(api.command.mock.calls[0]![1]);
  await waitFor(() =>
    expect((screen.getByRole('textbox', { name: '编辑待办' }) as HTMLInputElement).value).toBe(
      '修改后的待办'
    )
  );
  api.command.mockRejectedValueOnce(new Error('更新失败'));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await screen.findByText('更新失败');
  expect(api.command).toHaveBeenCalledTimes(3);
  expect((screen.getByRole('textbox', { name: '编辑待办' }) as HTMLInputElement).value).toBe(
    '修改后的待办'
  );
  expect(api.command.mock.calls[2]![1]).toEqual({
    title: '修改后的待办',
    completed: false,
    expectedRevision: 1
  });
  api.command.mockResolvedValueOnce({
    todo: { id: 'resolved-todo', title: '修改后的待办', completed: false, revision: 2 }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(api.command.mock.calls[3]![0]).toBe('/api/v1/personal-todos/resolved-todo')
  );
  await waitFor(() => expect(screen.queryByRole('textbox', { name: '编辑待办' })).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '编辑待办：修改后的待办' }));
  fireEvent.change(screen.getByRole('textbox', { name: '编辑待办' }), {
    target: { value: '取消的修改' }
  });
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(api.command).toHaveBeenCalledTimes(4);
});

it('keeps an unknown create visible across unrelated editing, cancel and drawer reopen', async () => {
  const existing = { id: 'existing-b', title: '已有待办B', completed: false, revision: 1 };
  api.get.mockImplementation(async (path: string) =>
    path.includes('personal-todos')
      ? { todos: [existing] }
      : path.includes('meeting-research')
        ? { items: [] }
        : { sources: [], events: [] }
  );
  api.command.mockRejectedValueOnce(new Error('结果未知'));
  setup('/?homeView=todos');
  let dialog = await screen.findByRole('dialog', { name: '全部待办' });
  const input = within(dialog).getByRole('textbox', { name: '新增待办' });
  fireEvent.change(input, { target: { value: '未确认待办A' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '添加' }));
  await within(dialog).findByText('结果未知');
  fireEvent.click(within(dialog).getByRole('button', { name: '编辑待办：已有待办B' }));
  expect(within(dialog).queryByRole('textbox', { name: '编辑待办' })).toBeNull();
  expect(
    (within(dialog).getByRole('textbox', { name: '新增待办' }) as HTMLInputElement).value
  ).toBe('未确认待办A');
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  expect(api.command).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole('button', { name: '重试原内容' })).toBeTruthy();
  fireEvent.keyDown(dialog, { key: 'Escape', keyCode: 27 });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '全部待办' }));
  dialog = await screen.findByRole('dialog', { name: '全部待办' });
  expect(
    within(dialog).getByText('上次新增结果尚未确认，请先重试原内容或明确另建待办。')
  ).toBeTruthy();
  api.command.mockResolvedValueOnce({
    todo: { id: 'resolved-a', title: '未确认待办A', completed: false, revision: 1 }
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '重试原内容' }));
  await waitFor(() => expect(api.command).toHaveBeenCalledTimes(2));
  expect(api.command.mock.calls[1]).toEqual(api.command.mock.calls[0]);
  await waitFor(() =>
    expect(within(dialog).queryByRole('button', { name: '重试原内容' })).toBeNull()
  );
  expect(api.command.mock.calls.every(([path]) => path === '/api/v1/personal-todos')).toBe(true);
});
