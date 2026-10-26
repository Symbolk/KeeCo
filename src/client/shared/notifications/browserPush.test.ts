import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiRequest } from '@keeco/shared/api/client';
import {
  browserPushState,
  browserPushError,
  enableBrowserPush,
  disableBrowserPush
} from './browserPush';
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: vi.fn() }));
const publicKey = btoa('a'.repeat(65)).replace(/=/g, '');
let subscription: {
  options: { applicationServerKey: ArrayBuffer };
  toJSON: () => object;
  unsubscribe: ReturnType<typeof vi.fn>;
};
let getSubscription: ReturnType<typeof vi.fn>,
  subscribe: ReturnType<typeof vi.fn>,
  permission: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  vi.mocked(apiRequest).mockReset();
  subscription = {
    options: {
      applicationServerKey: Uint8Array.from('a'.repeat(65), (c) => c.charCodeAt(0)).buffer
    },
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/test',
      keys: { p256dh: publicKey, auth: 'b'.repeat(22) }
    }),
    unsubscribe: vi.fn(async () => true)
  };
  getSubscription = vi.fn(async () => null);
  subscribe = vi.fn(async () => subscription);
  permission = vi.fn(async () => 'granted');
  const registration = {
    active: { state: 'activated' },
    pushManager: { getSubscription, subscribe }
  };
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('navigator', {
    serviceWorker: {
      register: vi.fn(async () => registration),
      getRegistration: vi.fn(async () => registration)
    }
  });
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: permission });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('requests permission from the user action, saves backend identity and restores status', async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce({ id: 'server-issued-id' });
  await enableBrowserPush('account', publicKey);
  expect(permission).toHaveBeenCalledTimes(1);
  expect(subscribe).toHaveBeenCalledWith({
    userVisibleOnly: true,
    applicationServerKey: expect.any(Uint8Array)
  });
  getSubscription.mockResolvedValue(subscription);
  vi.mocked(apiRequest).mockResolvedValueOnce({
    available: true,
    publicKey,
    subscriptions: [{ id: 'server-issued-id', lastStatus: 'accepted' }]
  });
  expect(await browserPushState('account')).toMatchObject({
    enabled: true,
    lastStatus: 'accepted'
  });
});
it('permission denial never reports a saved subscription or calls the backend', async () => {
  permission.mockResolvedValue('denied');
  await expect(enableBrowserPush('account', publicKey)).rejects.toThrow('通知权限未获准');
  expect(apiRequest).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
});
it('preserves a recoverable browser subscription after server failure and never marks enabled', async () => {
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'));
  await expect(enableBrowserPush('account', publicKey)).rejects.toThrow('offline');
  expect(localStorage.getItem('keeco.notification-push-binding')).toBeNull();
  expect(subscription.unsubscribe).not.toHaveBeenCalled();
});
it('unsubscribes at the server before clearing browser state and preserves retry on failure', async () => {
  localStorage.setItem(
    'keeco.notification-push-binding',
    JSON.stringify({ accountId: 'account', id: 'server-issued-id' })
  );
  getSubscription.mockResolvedValue(subscription);
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'));
  await expect(disableBrowserPush('account')).rejects.toThrow('offline');
  expect(subscription.unsubscribe).not.toHaveBeenCalled();
  expect(localStorage.getItem('keeco.notification-push-binding')).not.toBeNull();
  vi.mocked(apiRequest).mockResolvedValueOnce({ ok: true });
  await disableBrowserPush('account');
  expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem('keeco.notification-push-binding')).toBeNull();
});
it('replaces a rotated application key before registering and does not show the old binding as enabled', async () => {
  localStorage.setItem(
    'keeco.notification-push-binding',
    JSON.stringify({ accountId: 'account', id: 'old-server-id' })
  );
  getSubscription.mockResolvedValue(subscription);
  const rotatedKey = btoa('c'.repeat(65)).replace(/=/g, '');
  vi.mocked(apiRequest).mockResolvedValueOnce({
    available: true,
    publicKey: rotatedKey,
    subscriptions: [{ id: 'old-server-id', lastStatus: 'accepted' }]
  });
  expect(await browserPushState('account')).toMatchObject({ enabled: false });
  vi.mocked(apiRequest).mockResolvedValueOnce({ id: 'new-server-id' });
  await enableBrowserPush('account', rotatedKey);
  expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  expect(subscribe).toHaveBeenCalledWith({
    userVisibleOnly: true,
    applicationServerKey: Uint8Array.from('c'.repeat(65), (c) => c.charCodeAt(0))
  });
  expect(JSON.parse(localStorage.getItem('keeco.notification-push-binding')!)).toMatchObject({
    id: 'new-server-id'
  });
});
it('bounds a stalled browser provider request without falsely saving a registration', async () => {
  vi.useFakeTimers();
  subscribe.mockReturnValue(new Promise(() => {}));
  const result = expect(enableBrowserPush('account', publicKey)).rejects.toThrow(
    '连接浏览器推送服务超时'
  );
  await vi.advanceTimersByTimeAsync(60_000);
  await result;
  expect(apiRequest).not.toHaveBeenCalled();
  expect(localStorage.getItem('keeco.notification-push-binding')).toBeNull();
  expect(browserPushError(new DOMException('Registration failed', 'AbortError'))).toBe(
    '无法连接浏览器推送服务，请检查网络后重试。'
  );
});

it('recovers a registration completed after timeout without unsubscribing or registering twice', async () => {
  vi.useFakeTimers();
  let finish!: (value: typeof subscription) => void;
  subscribe.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const failed = expect(enableBrowserPush('account', publicKey)).rejects.toThrow(
    '连接浏览器推送服务超时'
  );
  await vi.advanceTimersByTimeAsync(60_000);
  await failed;
  finish(subscription);
  getSubscription.mockResolvedValue(subscription);
  vi.mocked(apiRequest).mockResolvedValueOnce({ id: 'server-issued-id' });
  await enableBrowserPush('account', publicKey);
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(subscription.unsubscribe).not.toHaveBeenCalled();
  expect(apiRequest).toHaveBeenCalledWith(
    expect.stringContaining('/subscribe'),
    expect.objectContaining({ body: expect.objectContaining({ accountId: 'account' }) })
  );
  expect(localStorage.getItem('keeco.notification-push-pending')).toBeNull();
});
it('does not reuse another account pending registration', async () => {
  localStorage.setItem(
    'keeco.notification-push-pending',
    JSON.stringify({ accountId: 'other', publicKey })
  );
  getSubscription.mockResolvedValue(subscription);
  vi.mocked(apiRequest).mockResolvedValueOnce({ id: 'new-id' });
  await enableBrowserPush('account', publicKey);
  expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  expect(subscribe).toHaveBeenCalledTimes(1);
});
