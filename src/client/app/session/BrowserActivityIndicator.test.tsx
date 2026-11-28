import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  BrowserActivityIndicator,
  BrowserActivityProvider,
  BrowserActivityRow
} from './BrowserActivityIndicator';
import { interactionsApi } from '@keeco/shared/api/interactions';
import { useBrowserActivityNavigation } from './useBrowserActivityNavigation';

const detail = vi.hoisted(() => vi.fn());
vi.mock('./sessionApi', () => ({ getSessionDetail: detail }));
const resource = {
  resourceId: 'browser-one',
  sessionIds: ['session-one'],
  pages: [
    {
      targetRef: 'page:one',
      target: { observationId: 'page-one', targetRef: 'page:one', revision: 1 },
      title: 'Video page',
      url: 'https://example.test/watch',
      media: { video: true, audio: false }
    }
  ]
};
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  detail.mockResolvedValue({
    session: { id: 'session-one', title: 'My chat', projectId: 'project-one' }
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  detail.mockReset();
});

it('shows only a small locator beside its session and project, and clears it after playback stops', async () => {
  const activity = vi
    .spyOn(interactionsApi, 'browserActivity')
    .mockResolvedValue({ resources: [resource] });
  const view = render(
    <MemoryRouter>
      <BrowserActivityProvider enabled>
        <div data-testid="session">
          <BrowserActivityRow sessionId="session-one">
            <a href="/session/session-one">My chat</a>
          </BrowserActivityRow>
        </div>
        <div data-testid="project">
          <BrowserActivityIndicator projectIds={['project-one']} />
        </div>
        <div data-testid="unrelated">
          <BrowserActivityIndicator projectIds={['other']} />
        </div>
      </BrowserActivityProvider>
    </MemoryRouter>
  );
  await act(async () => {});
  const link = within(view.getByTestId('session')).getByRole('link', { name: /视频播放中/ });
  expect(link.textContent).toBe('');
  expect(link.getAttribute('href')).toBe(
    '/session/session-one?browserResource=browser-one&browserPage=page-one'
  );
  expect(link.closest('a a')).toBeNull();
  expect(
    within(view.getByTestId('project')).getByRole('link', { name: /视频播放中/ })
  ).toBeTruthy();
  expect(view.getByTestId('unrelated').textContent).toBe('');
  expect(activity).toHaveBeenCalledTimes(1);
  activity.mockResolvedValue({ resources: [] });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(screen.queryByRole('link', { name: /视频播放中/ })).toBeNull();
  expect(screen.getByRole('link', { name: 'My chat' })).toBeTruthy();
});

it('retains a locator for an unsent conversation and removes revoked session sources', async () => {
  vi.spyOn(interactionsApi, 'browserActivity').mockResolvedValue({
    resources: [resource, { ...resource, resourceId: 'draft', sessionIds: [] }]
  });
  detail.mockRejectedValue(new Error('denied'));
  render(
    <MemoryRouter>
      <BrowserActivityProvider enabled>
        <BrowserActivityIndicator />
      </BrowserActivityProvider>
    </MemoryRouter>
  );
  await act(async () => {});
  expect(screen.getByRole('link', { name: /未发送的会话/ }).getAttribute('href')).toContain(
    '/session?browserResource=draft'
  );
  expect(screen.queryByRole('link', { name: /My chat/ })).toBeNull();
});

it('lets the user choose the exact page when multiple background pages belong to one session', async () => {
  vi.spyOn(interactionsApi, 'browserActivity').mockResolvedValue({
    resources: [
      {
        ...resource,
        pages: [
          ...resource.pages,
          {
            ...resource.pages[0],
            targetRef: 'page:two',
            target: { observationId: 'page-two', targetRef: 'page:two', revision: 2 },
            title: 'Second video',
            url: 'https://example.test/second'
          }
        ]
      }
    ]
  });
  render(
    <MemoryRouter>
      <BrowserActivityProvider enabled>
        <BrowserActivityIndicator sessionId="session-one" />
      </BrowserActivityProvider>
    </MemoryRouter>
  );
  await act(async () => {});
  const trigger = screen.getByRole('button', { name: '后台网页（2）' });
  expect(trigger.textContent).toBe('');
  fireEvent.click(trigger);
  expect(screen.getByRole('link', { name: /Video page/ }).getAttribute('href')).toContain(
    'browserPage=page-one'
  );
  const second = screen.getByRole('link', { name: /Second video/ });
  expect(second.getAttribute('href')).toContain('browserPage=page-two');
  fireEvent.click(second);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('opens only a resource authorized for the requested session and does not acquire control', async () => {
  const list = vi.spyOn(interactionsApi, 'listResources').mockResolvedValue({
    resources: [
      {
        resourceId: 'browser-one',
        kind: 'browser',
        status: 'ready',
        fence: 0,
        createdAt: '',
        updatedAt: ''
      }
    ]
  });
  const takeover = vi.spyOn(interactionsApi, 'takeover');
  const open = vi.fn(),
    onError = vi.fn();
  function Jump() {
    useBrowserActivityNavigation({
      sessionId: 'session-one',
      enabled: true,
      visit: 'visit-one',
      search: '?browserResource=browser-one',
      open,
      onError
    });
    return null;
  }
  render(<Jump />);
  await act(async () => {});
  expect(list).toHaveBeenCalledWith('browser', 'session-one', expect.any(AbortSignal));
  expect(open).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'interaction-resource', resourceId: 'browser-one' })
  );
  expect(takeover).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});
