import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CompanionWidget from './CompanionWidget';

const mock = vi.hoisted(() => ({
  command: vi.fn(),
  quiet: false,
  showMenu: vi.fn(),
  read: vi.fn(),
  runningIds: [] as string[]
}));
vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api')>()),
  apiGet: mock.read
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    user: { accountId: 'owner', id: 'member', tenantId: 'tenant' },
    status: 'authenticated'
  })
}));
vi.mock('./useCompanionWindow', () => ({
  useCompanionWindow: () => ({
    available: true,
    state: { enabled: true, quiet: mock.quiet },
    command: mock.command,
    showMenu: mock.showMenu
  })
}));
vi.mock('./useCompanionSignals', () => ({
  useCompanionSignals: () => ({
    visible: true,
    sessionIds: ['original-meeting'],
    runningIds: mock.runningIds,
    runningReady: true,
    todosReady: true,
    agendaReady: true,
    todoCount: 0,
    acknowledgeTodos: vi.fn()
  })
}));
beforeEach(() => {
  mock.command.mockResolvedValue(true);
  mock.showMenu.mockResolvedValue(null);
  mock.read.mockResolvedValue({ companion: { sessionId: 'existing-session' } });
  mock.runningIds = [];
  mock.quiet = false;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('opens the main companion session directly without a second composer or passive command', async () => {
  const { container } = render(<CompanionWidget />);
  expect(mock.command).not.toHaveBeenCalled();
  expect(mock.read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '打开KeeCo会话' }));
  await waitFor(() =>
    expect(mock.command).toHaveBeenCalledExactlyOnceWith({
      action: 'open',
      route: '/session/existing-session'
    })
  );
  expect(container.querySelector('textarea')).toBeNull();
  expect(container.querySelector('.companion-widget-panel')).toBeNull();
});
it('opens an ordinary new conversation when the legacy alias is absent', async () => {
  mock.read.mockResolvedValueOnce({ companion: null, handoffs: [] });
  render(<CompanionWidget />);
  fireEvent.click(screen.getByRole('button', { name: '打开KeeCo会话' }));
  await waitFor(() =>
    expect(mock.command).toHaveBeenCalledExactlyOnceWith({ action: 'open', route: '/session' })
  );
  expect(mock.read).toHaveBeenCalledExactlyOnceWith('/api/v1/personal-companion');
});

it('opens the single running session from its status and keeps keyboard movement', () => {
  mock.runningIds = ['owned-session'];
  render(<CompanionWidget />);
  fireEvent.pointerEnter(screen.getByRole('button', { name: '打开KeeCo会话' }));
  fireEvent.click(screen.getByRole('button', { name: '1 个会话正在执行' }));
  expect(mock.command).toHaveBeenLastCalledWith({
    action: 'open',
    route: '/session/owned-session'
  });
  fireEvent.keyDown(screen.getByRole('button', { name: '打开KeeCo会话' }), { key: 'ArrowUp' });
  expect(mock.command).toHaveBeenLastCalledWith({ action: 'move', direction: 'up' });
});
it('opens the existing main todo view', async () => {
  render(<CompanionWidget />);
  fireEvent.pointerEnter(screen.getByRole('button', { name: '打开KeeCo会话' }));
  fireEvent.click(screen.getByRole('button', { name: /查看待办/ }));
  await waitFor(() =>
    expect(mock.command).toHaveBeenCalledWith({ action: 'open', route: '/?homeView=todos' })
  );
});

it('allows retry after a failed session lookup without navigating to a broken route', async () => {
  mock.read.mockRejectedValueOnce(new Error('offline'));
  render(<CompanionWidget />);
  fireEvent.click(screen.getByRole('button', { name: '打开KeeCo会话' }));
  await screen.findByRole('alert');
  expect(mock.command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '打开KeeCo会话' }));
  await waitFor(() =>
    expect(mock.command).toHaveBeenCalledWith({
      action: 'open',
      route: '/session/existing-session'
    })
  );
  expect(screen.queryByRole('alert')).toBeNull();
});

it('only reveals status from the character and retains it until leaving the whole area', () => {
  const { container } = render(<CompanionWidget />);
  const card = container.querySelector('.companion-signals')!;
  const area = container.querySelector('.companion-widget-mini')!;
  expect(card.hasAttribute('hidden')).toBe(true);
  fireEvent.pointerEnter(area);
  expect(card.hasAttribute('hidden')).toBe(true);
  fireEvent.pointerEnter(screen.getByRole('button', { name: '打开KeeCo会话' }));
  expect(card.hasAttribute('hidden')).toBe(false);
  fireEvent.pointerEnter(card);
  expect(card.hasAttribute('hidden')).toBe(false);
  fireEvent.pointerLeave(area);
  expect(card.hasAttribute('hidden')).toBe(true);
});

it('opens the same account settings from the native menu', async () => {
  mock.showMenu.mockResolvedValueOnce('settings');
  render(<CompanionWidget />);
  fireEvent.contextMenu(screen.getByRole('button', { name: '打开KeeCo会话' }));
  await waitFor(() =>
    expect(mock.command).toHaveBeenCalledWith({ action: 'open', route: '/settings/companion' })
  );
  expect(mock.read).not.toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('opens a native menu with the keyboard, restores focus on dismissal and handles its actions', async () => {
  const { container } = render(<CompanionWidget />);
  const trigger = screen.getByRole('button', { name: '打开KeeCo会话' });
  fireEvent.keyDown(trigger, { key: 'F10', shiftKey: true });
  await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
  expect(mock.showMenu).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(trigger);
  expect(container.querySelector('.companion-signals')!.hasAttribute('hidden')).toBe(true);
  mock.showMenu.mockResolvedValueOnce('settings');
  fireEvent.contextMenu(trigger);
  await waitFor(() =>
    expect(mock.command).toHaveBeenLastCalledWith({ action: 'open', route: '/settings/companion' })
  );
  mock.showMenu.mockResolvedValueOnce('hide');
  fireEvent.contextMenu(trigger);
  await waitFor(() => expect(mock.command).toHaveBeenLastCalledWith({ action: 'hide' }));
  expect(container.querySelector('textarea')).toBeNull();
});

it('shows the resident meeting through Koala and opens its original session', async () => {
  const { publishCompanionMeetings } = await import('./meetingActivity');
  const publisher = publishCompanionMeetings('owner:tenant:member', () => [
    { sessionId: 'original-meeting', captureId: 'trusted-capture', state: 'recording' }
  ]);
  try {
    const { container } = render(<CompanionWidget />);
    fireEvent.pointerEnter(screen.getByRole('button', { name: '打开KeeCo会话' }), {
      pointerType: 'mouse'
    });
    fireEvent.click(await screen.findByRole('button', { name: '会议录音中' }));
    expect(mock.command).toHaveBeenCalledWith({
      action: 'open',
      route: '/session/original-meeting?meeting=1'
    });
    expect(mock.read).not.toHaveBeenCalled();
    expect(container.querySelector('.companion-character')?.getAttribute('data-working')).toBe(
      'true'
    );
  } finally {
    publisher.close();
  }
});
