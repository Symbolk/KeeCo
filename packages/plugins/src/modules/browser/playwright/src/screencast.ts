/**
 * CDP screencast frame source (WP07 slice B, design §12.1) — the driver-level
 * capture path for `cdp-screencast` view transport.
 *
 * One CDP session per resource page. Frames are INVALIDATION-DRIVEN in
 * headless (WP01 spike: the frame rhythm follows content change, not vsync —
 * `view.live_frames` must never promise a fixed fps), so this module only
 * forwards what Chromium sends: lossless PNG bytes plus the layout metadata
 * needed to derive the coordinate transform. The CAPTURE runner acknowledges
 * every frame to Chromium even when the consumer drops it — a missing ack
 * stalls the stream permanently.
 *
 * Attachment writing, rate gating and FrameHub ingestion live one level up
 * (@keeco/browser-use frame-source): this module stays driver-only, with no
 * knowledge of the interaction store or the artifact plane.
 */

import { BROWSER_FRAME_MAX_EDGE_PX, BROWSER_FRAME_INTERVAL_MS } from '@keeco/interaction-contracts';
import { createHash } from 'node:crypto';
import type { BrowserContext, CDPSession, Page } from 'playwright';

/** One captured frame, decoded and digested, with CDP layout metadata. */
export interface ScreencastCapture {
  readonly bytes: Uint8Array;
  readonly mimeType: 'image/png' | 'image/jpeg';
  readonly byteSize: number;
  /** sha256:<hex> over the frame bytes. */
  readonly digest: string;
  readonly capturedAt: string;
  /** CSS layout viewport at capture (the logical coordinate space). */
  readonly deviceWidth: number;
  readonly deviceHeight: number;
  readonly surfaceRevision?: number;
}

export interface ScreencastHandle {
  /** Stop casting and detach the CDP session; idempotent. */
  stop(): Promise<void>;
  /** Request a settled paint after a viewport change, even on a static page. */
  refresh?(): Promise<void>;
}

export interface ScreencastOptions {
  /** Shared with viewport emulation: Chromium screenshot scale is session-local. */
  readonly cdpSession?: CDPSession;
  readonly surfaceRevision?: () => number;
  readonly deviceScaleFactor?: () => number;
  /** Lossless by default: text edges must survive live viewing. */
  readonly format?: 'png' | 'jpeg';
  /** JPEG quality 1–100 when explicitly selecting JPEG. */
  readonly quality?: number;
  /** Capture ceiling in px; the live-view budget is separate from model images. */
  readonly maxWidth?: number;
  readonly maxHeight?: number;
}

interface ScreencastFrameParams {
  readonly data?: string;
  readonly refresh?: boolean;
  readonly sessionId?: number;
  readonly metadata?: {
    readonly deviceWidth?: number;
    readonly deviceHeight?: number;
  };
}

/**
 * Start a screencast on one page. `onCapture` runs per frame; it may be
 * async, but a slow consumer does NOT stall Chromium (the ack happens
 * immediately, captures are keep-latest upstream of the callback).
 */
export async function startScreencast(
  page: Page,
  options: ScreencastOptions,
  onCapture: (capture: ScreencastCapture) => void
): Promise<ScreencastHandle> {
  const context = page.context() as BrowserContext;
  const cdp: CDPSession = options.cdpSession ?? (await context.newCDPSession(page));
  let stopped = false;
  const format = options.format ?? 'png';
  let pending: ScreencastFrameParams | undefined;
  let capturing = false;
  let lastCapturedAt = 0;
  const deliver = async () => {
    if (capturing || stopped) return;
    capturing = true;
    try {
      while (pending && !stopped) {
        const wait = BROWSER_FRAME_INTERVAL_MS - (Date.now() - lastCapturedAt);
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        if (stopped) return;
        const params = pending;
        pending = undefined;
        const viewport = page.viewportSize();
        const revision = options.surfaceRevision?.();
        let data = params.data!;
        // CDP screencast is always CSS-resolution. A screenshot retains device
        // pixels; the screencast is its invalidation signal, not a polling loop.
        if (
          params.refresh ||
          (options.deviceScaleFactor?.() ?? 1) > 1 ||
          (viewport &&
            (viewport.width !== params.metadata?.deviceWidth ||
              viewport.height !== params.metadata?.deviceHeight))
        ) {
          const screenshot = await cdp.send('Page.captureScreenshot', {
            format,
            captureBeyondViewport: false,
            ...(format === 'jpeg' ? { quality: options.quality ?? 90 } : {})
          });
          data = screenshot.data;
        }
        if (stopped || revision !== options.surfaceRevision?.()) continue;
        const bytes = Buffer.from(data, 'base64');
        lastCapturedAt = Date.now();
        onCapture({
          bytes: new Uint8Array(bytes),
          mimeType: format === 'png' ? 'image/png' : 'image/jpeg',
          byteSize: bytes.length,
          digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
          capturedAt: new Date().toISOString(),
          deviceWidth: viewport?.width ?? params.metadata?.deviceWidth ?? 0,
          deviceHeight: viewport?.height ?? params.metadata?.deviceHeight ?? 0,
          ...(revision === undefined ? {} : { surfaceRevision: revision })
        });
      }
    } catch {
      // Navigation may interrupt a capture; the next invalidation retries it.
    } finally {
      capturing = false;
    }
  };
  const onFrame = (params: ScreencastFrameParams) => {
    void cdp
      .send('Page.screencastFrameAck', { sessionId: params.sessionId ?? 0 })
      .catch(() => undefined);
    if (stopped || typeof params.data !== 'string' || !params.data) return;
    pending = pending?.refresh ? { ...params, refresh: true } : params;
    void deliver();
  };
  cdp.on('Page.screencastFrame', onFrame);
  try {
    await cdp.send('Page.startScreencast', {
      format,
      ...(format === 'jpeg' ? { quality: options.quality ?? 90 } : {}),
      maxWidth: options.maxWidth ?? BROWSER_FRAME_MAX_EDGE_PX,
      maxHeight: options.maxHeight ?? BROWSER_FRAME_MAX_EDGE_PX
    });
  } catch (error) {
    stopped = true;
    cdp.off('Page.screencastFrame', onFrame);
    if (!options.cdpSession) await cdp.detach().catch(() => undefined);
    throw error;
  }

  return {
    async refresh() {
      if (stopped) return;
      pending = { refresh: true };
      await deliver();
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      pending = undefined;
      cdp.off('Page.screencastFrame', onFrame);
      await cdp.send('Page.stopScreencast').catch(() => undefined);
      if (!options.cdpSession) await cdp.detach().catch(() => undefined);
    }
  };
}
