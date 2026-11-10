import type { NotificationPushStatus } from '@keeco/contracts';
import { apiRequest } from '@keeco/shared/api/client';

const endpoint = '/api/self/v1/notifications/push';
const bindingKey = 'keeco.notification-push-binding';
const pendingKey = 'keeco.notification-push-pending';
function pendingBinding(): { accountId: string; publicKey: string } | null {
  try {
    return JSON.parse(localStorage.getItem(pendingKey) ?? 'null');
  } catch {
    return null;
  }
}
export function browserPushError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return '浏览器未允许后台推送，订阅没有保存。';
    if (error.name === 'NotSupportedError') return '当前浏览器不支持后台通知。';
    if (error.name === 'SecurityError') return '浏览器阻止了通知登记，请检查站点安全设置。';
    if (error.name === 'AbortError' || error.name === 'NetworkError')
      return '无法连接浏览器推送服务，请检查网络后重试。';
  }
  return error instanceof Error ? error.message : '通知设置失败，请重试。';
}
export const supportsBrowserPush = () =>
  globalThis.isSecureContext === true &&
  typeof Notification !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in globalThis;
function binding(): { accountId: string; id: string } | null {
  try {
    return JSON.parse(localStorage.getItem(bindingKey) ?? 'null');
  } catch {
    return null;
  }
}
const applicationKey = (value: string) =>
  Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
function matchesKey(subscription: PushSubscription, publicKey: string) {
  const expected = applicationKey(publicKey);
  const current = subscription.options.applicationServerKey;
  return (
    !!current &&
    current.byteLength === expected.length &&
    new Uint8Array(current).every((byte, index) => byte === expected[index])
  );
}
export async function browserPushState(accountId: string) {
  const status = await apiRequest<NotificationPushStatus>(endpoint);
  const saved = binding();
  const current =
    saved?.accountId === accountId
      ? status.subscriptions.find((item) => item.id === saved.id)
      : null;
  const registration = supportsBrowserPush()
    ? await navigator.serviceWorker.getRegistration('/keeco-notifications-sw.js')
    : null;
  const subscription = await registration?.pushManager.getSubscription();
  return {
    ...status,
    enabled:
      !!current &&
      !!subscription &&
      !!status.publicKey &&
      matchesKey(subscription, status.publicKey) &&
      Notification.permission === 'granted',
    lastStatus: current?.lastStatus ?? null
  };
}
export async function enableBrowserPush(accountId: string, publicKey: string) {
  if (!supportsBrowserPush()) throw new Error('当前浏览器不支持后台通知。');
  // Must be called directly from the user's click, before any network round trip.
  if ((await Notification.requestPermission()) !== 'granted')
    throw new Error('通知权限未获准，请在浏览器设置中允许通知后重试。');
  const registration = await navigator.serviceWorker.register('/keeco-notifications-sw.js', {
    scope: '/',
    updateViaCache: 'none'
  });
  // ready belongs to this origin's controlling worker. Wait for this exact registration instead.
  const active = registration.active ?? registration.installing ?? registration.waiting;
  if (active && active.state !== 'activated')
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        active.removeEventListener('statechange', changed);
        reject(new Error('通知初始化超时，请重试。'));
      }, 15_000);
      const changed = () => {
        if (active.state === 'activated' || active.state === 'redundant') {
          clearTimeout(timer);
          active.removeEventListener('statechange', changed);
          if (active.state === 'activated') resolve();
          else reject(new Error('通知初始化失败，请重试。'));
        }
      };
      active.addEventListener('statechange', changed);
      changed();
    });
  let subscription = await registration.pushManager.getSubscription();
  const saved = binding();
  const pending = pendingBinding();
  if (
    subscription &&
    saved?.accountId !== accountId &&
    !(pending?.accountId === accountId && pending.publicKey === publicKey)
  ) {
    if (!(await subscription.unsubscribe())) throw new Error('旧通知登记尚未取消，请重试。');
    subscription = null;
  }
  const bytes = applicationKey(publicKey);
  // A rotated server key requires replacing the old browser registration's subscription.
  if (subscription && !matchesKey(subscription, publicKey)) {
    if (!(await subscription.unsubscribe())) throw new Error('旧通知登记尚未取消，请重试。');
    subscription = null;
  }
  // A browser may finish registering after our UI deadline. Keep only the requesting
  // account/key association so a retry can save that completed registration without recreating it.
  localStorage.setItem(pendingKey, JSON.stringify({ accountId, publicKey }));
  if (!subscription) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      subscription = await Promise.race([
        registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error('连接浏览器推送服务超时。请稍后重试，已完成的登记会继续使用。')),
            60_000
          );
        })
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }
  const receipt = await apiRequest<{ id: string }>(`${endpoint}/subscribe`, {
    method: 'POST',
    body: { accountId, subscription: subscription.toJSON() }
  });
  try {
    localStorage.setItem(bindingKey, JSON.stringify({ accountId, id: receipt.id }));
    localStorage.removeItem(pendingKey);
  } catch {
    await apiRequest(`${endpoint}/unsubscribe`, { method: 'POST', body: { id: receipt.id } }).catch(
      () => undefined
    );
    await subscription.unsubscribe();
    throw new Error('浏览器未能保存通知状态，请允许站点存储后重试。');
  }
}
export async function disableBrowserPush(accountId: string) {
  const saved = binding();
  if (saved?.accountId === accountId)
    await apiRequest(`${endpoint}/unsubscribe`, { method: 'POST', body: { id: saved.id } });
  const registration = supportsBrowserPush()
    ? await navigator.serviceWorker.getRegistration('/keeco-notifications-sw.js')
    : null;
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription && !(await subscription.unsubscribe()))
    throw new Error('浏览器未确认取消通知，请重试。');
  localStorage.removeItem(bindingKey);
  localStorage.removeItem(pendingKey);
}
