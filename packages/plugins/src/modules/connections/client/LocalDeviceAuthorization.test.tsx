import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '@keeco/shared/api/errors';
import { LocalDeviceAuthorization } from './LocalDeviceAuthorization';
const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: request }));

const mobile = vi.hoisted(() => ({ present: vi.fn(), perform: vi.fn() }));
vi.mock('@keeco/shared/api/mobileNativeTransport', () => ({
  hasMobileNativeCarrier: mobile.present
}));
vi.mock('@keeco/shared/api/mobileDevice', () => ({ performMobileDeviceAction: mobile.perform }));

const origin = 'https://enterprise.example.test';
const challenge = {
  userCode: 'ABCD-1234-EFGH-5678',
  expiresAt: '2030-10-18T23:00:00Z',
  verificationUrl: `${origin}/device/authorize`
};
const connected = vi.fn();
const closed = vi.fn();
function mount(onConnectedFn: () => void = connected, { open = true } = {}) {
  // Mirror the app-wide client (main.tsx): focus refetching is OFF by
  // default, so every focus recovery below must come from THIS page's own
  // opt-in, never from the client baseline.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } }
  });
  const renderPage = (fn: () => void) => (
    <QueryClientProvider client={client}>
      <LocalDeviceAuthorization
        open={open}
        initialOrigin={origin}
        onConnected={fn}
        onClose={closed}
      />
    </QueryClientProvider>
  );
  const view = render(renderPage(onConnectedFn));
  return { ...view, rerenderConnected: (fn: () => void) => view.rerender(renderPage(fn)) };
}
beforeEach(() => {
  mobile.present.mockReturnValue(false);
  mobile.perform.mockReset();
  request.mockReset();
  connected.mockReset();
  closed.mockReset();
});

/** The native transport's typed transient 503 (native carrier unavailable). */
const transientNativeUnavailable = () =>
  new ApiError(503, '本机安全组件暂不可用', { error: { code: 'mobile_native_unavailable' } });
const callsTo = (action: string) =>
  request.mock.calls.filter(([path]) => typeof path === 'string' && path.endsWith(action)).length;
/** Faithful browser round trip: the document actually goes hidden, then
 *  visible again, firing the visibilitychange event react-query's
 *  focusManager listens for on window. */
const returnFromBrowser = () => {
  const setVisibility = (state: DocumentVisibilityState) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => state
    });
    window.dispatchEvent(new Event('visibilitychange'));
  };
  setVisibility('hidden');
  setVisibility('visible');
};
/** Faithful network reconnect: offline then online, the events react-query's
 *  onlineManager listens for (it only reacts on a real transition). */
const reconnectNetwork = () => {
  window.dispatchEvent(new Event('offline'));
  window.dispatchEvent(new Event('online'));
};

it('keeps the enterprise address after a start failure and retries only on request', async () => {
  request
    .mockRejectedValueOnce(Error('企业地址暂时不可达'))
    .mockResolvedValueOnce(challenge)
    .mockResolvedValue({ state: 'pending' });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  await screen.findByText('企业地址暂时不可达');
  expect((screen.getByLabelText('KeeCo Web 地址') as HTMLInputElement).value).toBe(origin);
  expect(request).toHaveBeenCalledTimes(1);
  expect(connected).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  await screen.findByLabelText('设备授权码');
  expect(request.mock.calls.filter(([path]) => path.endsWith('/start'))).toHaveLength(2);
});

it('recovers a failed status check without creating another device challenge', async () => {
  let checks = 0;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/start')) return challenge;
    if (++checks === 1) throw Error('企业网络暂时不可用');
    return { state: 'connected' };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  await screen.findByText('暂时无法确认连接状态');
  expect(screen.getByText('企业网络暂时不可用')).toBeTruthy();
  expect(screen.getByLabelText('设备授权码').textContent).toContain(
    challenge.userCode.replaceAll('-', '')
  );
  expect(connected).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新核验' }));
  await waitFor(() => expect(connected).toHaveBeenCalledTimes(1));
  expect(request.mock.calls.filter(([path]) => path.endsWith('/start'))).toHaveLength(1);
});

it('hides an expired code and replaces it with one click using the original start action', async () => {
  let starts = 0;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/start'))
      return {
        ...challenge,
        userCode: ++starts === 1 ? challenge.userCode : 'WXYZ-1234-EFGH-5678'
      };
    return { state: starts === 1 ? 'expired' : 'pending' };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  await screen.findByText('设备授权码已过期');
  expect(screen.queryByLabelText('设备授权码')).toBeNull();
  expect(screen.queryByRole('link', { name: '打开 KeeCo Web 授权' })).toBeNull();
  expect(screen.queryByRole('button', { name: '复制授权码' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新生成授权码' }));
  await screen.findByText('WXYZ');
  expect(request).toHaveBeenCalledWith('/api/v1/account/connection/authorization/start', {
    method: 'POST',
    body: { origin }
  });
  expect(starts).toBe(2);
  expect(connected).not.toHaveBeenCalled();
});

it('keeps cancellation failures visible and allows retry without claiming completion', async () => {
  let cancellations = 0;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/start')) return challenge;
    if (path.endsWith('/cancel')) {
      if (++cancellations === 1) throw Error('取消尚未确认，请重试。');
      return { state: 'canceled' };
    }
    return { state: 'pending' };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
  fireEvent.click(await screen.findByRole('button', { name: /取消本次授权/ }));
  await screen.findByText('取消尚未确认，请重试。');
  expect(screen.getByLabelText('设备授权码')).toBeTruthy();
  expect(closed).not.toHaveBeenCalled();
  expect(connected).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: /取消本次授权/ }));
  await screen.findByRole('button', { name: /生成设备授权码/ });
  expect(cancellations).toBe(2);
});

it(
  'auto-recovers a transient native-host 503 via bounded typed retry without a new challenge',
  { timeout: 12000 },
  async () => {
    let checks = 0;
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/start')) return challenge;
      if (path.endsWith('/status')) {
        checks += 1;
        if (checks === 1) throw transientNativeUnavailable();
        return { state: 'connected' };
      }
      return { state: 'pending' };
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
    // The interval's first tick is 3s away and no focus event is dispatched,
    // so a completion observed inside 2.5s can only come from the typed retry.
    await waitFor(() => expect(connected).toHaveBeenCalledTimes(1), { timeout: 2500 });
    expect(checks).toBe(2);
    expect(callsTo('/start')).toBe(1);
  }
);

it(
  'recovers exhausted transient retries on browser return without a new challenge or duplicate completion',
  { timeout: 15000 },
  async () => {
    let browserReturned = false;
    let checks = 0;
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/start')) return challenge;
      if (path.endsWith('/status')) {
        checks += 1;
        if (!browserReturned) throw transientNativeUnavailable();
        return { state: 'connected' };
      }
      return { state: 'pending' };
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
    // All three attempts (initial + 2 typed retries) fail while the host is
    // "paused for the browser"; interval polling stops on the error state.
    await screen.findByText('暂时无法确认连接状态', {}, { timeout: 8000 });
    expect(checks).toBe(3);
    expect(callsTo('/start')).toBe(1);
    browserReturned = true;
    returnFromBrowser();
    await waitFor(() => expect(connected).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(checks).toBe(4);
    expect(callsTo('/start')).toBe(1);
  }
);

it(
  'never auto-recovers a non-transient status failure and keeps the explicit retry action',
  { timeout: 8000 },
  async () => {
    let checks = 0;
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/start')) return challenge;
      if (path.endsWith('/status')) {
        checks += 1;
        if (checks === 1) throw Error('企业网络暂时不可用');
        return { state: 'connected' };
      }
      return { state: 'pending' };
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
    await screen.findByText('暂时无法确认连接状态');
    // Non-transient: no typed retry (exactly one status call) and neither the
    // browser-return focus event nor a network reconnect — the app client has
    // focus refetch off globally, reconnect stays gated by the same rule —
    // may refetch it automatically.
    expect(checks).toBe(1);
    returnFromBrowser();
    reconnectNetwork();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(checks).toBe(1);
    expect(connected).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '重新核验' }));
    await waitFor(() => expect(connected).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(checks).toBe(2);
    expect(callsTo('/start')).toBe(1);
  }
);

it(
  'does not refetch on focus, reconnect or poll once the challenge reaches a terminal state',
  { timeout: 10000 },
  async () => {
    let checks = 0;
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/start')) return challenge;
      if (path.endsWith('/status')) {
        checks += 1;
        return { state: 'expired' };
      }
      return { state: 'pending' };
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
    await screen.findByText('设备授权码已过期');
    expect(checks).toBe(1);
    // Cover a full polling beat: the interval's first tick would land at 3s,
    // so a 3.5s window with no second call substantiates "no polling" — and
    // the faithful browser-return and reconnect events must fetch nothing.
    returnFromBrowser();
    reconnectNetwork();
    await new Promise((resolve) => setTimeout(resolve, 3500));
    expect(checks).toBe(1);
    expect(connected).not.toHaveBeenCalled();
  }
);

it(
  'notifies completion once even when the parent re-renders with a fresh callback identity',
  { timeout: 8000 },
  async () => {
    const laterConnected = vi.fn();
    request.mockImplementation(async (path: string) =>
      path.endsWith('/start') ? challenge : { state: 'connected' }
    );
    const view = mount();
    fireEvent.click(await screen.findByRole('button', { name: /生成设备授权码/ }));
    await waitFor(() => expect(connected).toHaveBeenCalledTimes(1), { timeout: 4000 });
    // ProfileUnifiedConnection passes an inline arrow: every parent re-render
    // is a new onConnected identity and re-fires this effect. The completed
    // challenge must not be re-notified (nor anything re-consumed).
    view.rerenderConnected(laterConnected);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(laterConnected).not.toHaveBeenCalled();
    expect(connected).toHaveBeenCalledTimes(1);
    expect(callsTo('/start')).toBe(1);
    // A COMPLETED challenge is terminal: neither browser return nor network
    // reconnect may fetch (or re-consume) anything about it again.
    const settled = callsTo('/status');
    returnFromBrowser();
    reconnectNetwork();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(callsTo('/status')).toBe(settled);
    expect(laterConnected).not.toHaveBeenCalled();
  }
);

it(
  'never issues any request while the modal is closed, even on focus and reconnect',
  { timeout: 8000 },
  async () => {
    request.mockImplementation(async () => challenge);
    mount(connected, { open: false });
    await new Promise((resolve) => setTimeout(resolve, 400));
    returnFromBrowser();
    reconnectNetwork();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(request).not.toHaveBeenCalled();
  }
);

it('opens the existing challenge in the mobile system browser and can retry a failed handoff', async () => {
  mobile.present.mockReturnValue(true);
  mobile.perform
    .mockRejectedValueOnce(Error('unavailable'))
    .mockResolvedValue({ status: 'opened' });
  request.mockImplementation(async (path: string) =>
    path.endsWith('/start') ? challenge : { state: 'pending' }
  );
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '生成设备授权码' }));
  const open = await screen.findByRole('button', { name: '打开 KeeCo Web 授权' });
  fireEvent.click(open);
  await screen.findByText('无法打开系统浏览器，请重试。');
  fireEvent.click(open);
  await waitFor(() => expect(mobile.perform).toHaveBeenCalledTimes(2));
  expect(mobile.perform).toHaveBeenLastCalledWith(
    'browser.open',
    { url: `${challenge.verificationUrl}#code=${challenge.userCode}` },
    expect.any(AbortSignal)
  );
  expect(callsTo('/start')).toBe(1);
  expect(connected).not.toHaveBeenCalled();
});
