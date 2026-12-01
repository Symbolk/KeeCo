import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { CDPSession, Page } from 'playwright';
import { startScreencast, type ScreencastCapture } from '@keeco/browser-use-playwright';
import { BROWSER_FRAME_INTERVAL_MS } from '@keeco/interaction-contracts';

const still = Buffer.from([0x89, 0x50]).toString('base64');

function fixture() {
  const cdp = Object.assign(new EventEmitter(), {
    send: vi.fn(async (method: string, _params?: unknown) =>
      method === 'Page.captureScreenshot' ? { data: still } : {}
    )
  });
  const mainFrame = {};
  const page = Object.assign(new EventEmitter(), {
    context: () => ({}),
    mainFrame: () => mainFrame,
    viewportSize: () => ({ width: 800, height: 600 })
  });
  const frames: ScreencastCapture[] = [];
  const cast = startScreencast(
    page as unknown as Page,
    {
      cdpSession: cdp as unknown as CDPSession
    },
    (frame) => frames.push(frame)
  );
  return { cdp, page, frames, cast };
}

it('uses one compositor stream for successive human and agent inputs and settles once', async () => {
  vi.useFakeTimers();
  const { cdp, frames, cast } = fixture();
  const handle = await cast;
  try {
    for (let gesture = 1; gesture <= 3; gesture++) {
      const input = handle.beginInput!();
      await input.ready;
      input.finish();
      cdp.emit('Page.screencastFrame', {
        sessionId: gesture,
        data: Buffer.from([0xff, 0xd8, gesture]).toString('base64')
      });
      await vi.advanceTimersByTimeAsync(40);
      expect(frames.at(-1)?.bytes[2]).toBe(gesture);
      expect(frames.at(-1)?.motion).toBe(true);
    }
    await vi.advanceTimersByTimeAsync(BROWSER_FRAME_INTERVAL_MS);
    expect(frames.at(-1)?.mimeType).toBe('image/png');
    const methods = cdp.send.mock.calls.map(([name]) => name);
    expect(methods.filter((s) => s === 'Page.startScreencast')).toHaveLength(1);
    expect(methods.filter((s) => s === 'Page.captureScreenshot')).toHaveLength(1);
    expect(methods).not.toContain('Page.stopScreencast');
  } finally {
    await handle.stop();
    vi.useRealTimers();
  }
});

it('keeps scrolling at compositor cadence through the animation tail and eventually restores the still', async () => {
  vi.useFakeTimers();
  const { cdp, frames, cast } = fixture();
  const handle = await cast;
  try {
    const input = handle.beginInput!('scroll');
    await input.ready;
    const paint = () => cdp.emit('Page.screencastFrame', { sessionId: 1, data: still });
    // Beyond the initial input burst, two consecutive 60 Hz paints should
    // both reach the viewer while the page continues moving after release.
    await vi.advanceTimersByTimeAsync(150);
    input.finish();
    for (let i = 0; i < 9; i++) {
      paint();
      await vi.advanceTimersByTimeAsync(17);
    }
    expect(frames).toHaveLength(9);
    expect(frames.every((frame) => frame.motion)).toBe(true);
    await vi.advanceTimersByTimeAsync(BROWSER_FRAME_INTERVAL_MS);
    expect(frames.at(-1)?.mimeType).toBe('image/png');
    const next = handle.beginInput!('scroll');
    await next.ready;
    next.finish();
    for (let i = 0; i < 35; i++) {
      paint();
      await vi.advanceTimersByTimeAsync(17);
    }
    expect(frames.at(-1)?.mimeType).toBe('image/png');
  } finally {
    await handle.stop();
    vi.useRealTimers();
  }
});

it('a replaced document releases a stuck screenshot without publishing its late pixels', async () => {
  vi.useFakeTimers();
  const { cdp, page, frames, cast } = fixture();
  const handle = await cast;
  try {
    let resolveOld!: (value: { data: string }) => void;
    cdp.send.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        })
    );
    await vi.advanceTimersByTimeAsync(BROWSER_FRAME_INTERVAL_MS);
    const input = handle.beginInput!();
    const ready = vi.fn();
    void input.ready.then(ready);
    page.emit('framenavigated', {});
    page.emit('domcontentloaded');
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).not.toHaveBeenCalled();
    page.emit('framenavigated', page.mainFrame());
    page.emit('domcontentloaded');
    await input.ready;
    resolveOld({ data: still });
    await vi.advanceTimersByTimeAsync(0);
    expect(frames).toHaveLength(0);
    input.finish(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(frames.map((frame) => frame.mimeType)).toEqual(['image/png']);
  } finally {
    await handle.stop();
    vi.useRealTimers();
  }
});

it('defers lossless still while inputActive is true, surfaces onScreenshotPending barrier, and captures still on refresh once idle', async () => {
  vi.useFakeTimers();
  const pendingCaptures: Promise<void>[] = [];
  let active = true;
  const cdp = Object.assign(new EventEmitter(), {
    send: vi.fn(async (method: string) =>
      method === 'Page.captureScreenshot' ? { data: still } : {}
    )
  });
  const mainFrame = {};
  const page = Object.assign(new EventEmitter(), {
    context: () => ({}),
    mainFrame: () => mainFrame,
    viewportSize: () => ({ width: 800, height: 600 })
  });
  const frames: ScreencastCapture[] = [];
  const handle = await startScreencast(
    page as unknown as Page,
    {
      cdpSession: cdp as unknown as CDPSession,
      inputActive: () => active,
      onScreenshotPending: (p) => pendingCaptures.push(p)
    },
    (frame) => frames.push(frame)
  );
  try {
    cdp.emit('Page.screencastFrame', {
      sessionId: 1,
      data: Buffer.from([0xff, 0xd8, 1]).toString('base64')
    });
    await vi.advanceTimersByTimeAsync(BROWSER_FRAME_INTERVAL_MS);
    expect(cdp.send.mock.calls.filter(([m]) => m === 'Page.captureScreenshot')).toHaveLength(0);
    expect(frames.at(-1)?.motion).toBe(true);

    active = false;
    const refreshed = handle.refresh!();
    await vi.advanceTimersByTimeAsync(BROWSER_FRAME_INTERVAL_MS);
    await refreshed;
    expect(cdp.send.mock.calls.filter(([m]) => m === 'Page.captureScreenshot')).toHaveLength(1);
    expect(pendingCaptures).toHaveLength(1);
    await Promise.all(pendingCaptures);
    expect(frames.at(-1)?.mimeType).toBe('image/png');
  } finally {
    await handle.stop();
    vi.useRealTimers();
  }
});
