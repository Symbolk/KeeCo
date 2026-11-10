/**
 * CDP screencast frame source (WP07 slice B, design §12.1) — the driver-level
 * capture path for `cdp-screencast` view transport.
 *
 * One CDP session per resource page. Frames are INVALIDATION-DRIVEN in
 * headless (WP01 spike: the frame rhythm follows content change, not vsync —
 * `view.live_frames` must never promise a fixed fps), so this module only
 * forwards what Chromium sends: base64 JPEG bytes plus the layout metadata
 * needed to derive the coordinate transform. The CAPTURE runner acknowledges
 * every frame to Chromium even when the consumer drops it — a missing ack
 * stalls the stream permanently.
 *
 * Attachment writing, rate gating and FrameHub ingestion live one level up
 * (@keeco/browser-use frame-source): this module stays driver-only, with no
 * knowledge of the interaction store or the artifact plane.
 */

import { createHash } from 'node:crypto';
import type { BrowserContext, CDPSession, Page } from 'playwright';

/** One captured frame, decoded and digested, with CDP layout metadata. */
export interface ScreencastCapture {
  readonly bytes: Uint8Array;
  readonly mimeType: 'image/jpeg';
  readonly byteSize: number;
  /** sha256:<hex> over the frame bytes. */
  readonly digest: string;
  readonly capturedAt: string;
  /** CSS layout viewport at capture (the logical coordinate space). */
  readonly deviceWidth: number;
  readonly deviceHeight: number;
}

export interface ScreencastHandle {
  /** Stop casting and detach the CDP session; idempotent. */
  stop(): Promise<void>;
}

export interface ScreencastOptions {
  /** JPEG quality 1–100 (Chromium default 80; spike used 60). */
  readonly quality?: number;
  /** Capture ceiling in px; Chromium scales down to fit (spike: 1600 edge). */
  readonly maxWidth?: number;
  readonly maxHeight?: number;
}

interface ScreencastFrameParams {
  readonly data?: string;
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
  const cdp: CDPSession = await context.newCDPSession(page);
  let stopped = false;
  cdp.on('Page.screencastFrame', (params: ScreencastFrameParams) => {
    // Acknowledge first, unconditionally: a consumer that drops the frame
    // must never stall Chromium's capture stream.
    const sessionId = params.sessionId ?? 0;
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
    if (stopped || typeof params.data !== 'string' || params.data.length === 0) return;
    const bytes = Buffer.from(params.data, 'base64');
    onCapture({
      bytes: new Uint8Array(bytes),
      mimeType: 'image/jpeg',
      byteSize: bytes.length,
      digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      capturedAt: new Date().toISOString(),
      deviceWidth: params.metadata?.deviceWidth ?? 0,
      deviceHeight: params.metadata?.deviceHeight ?? 0
    });
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: options.quality ?? 60,
    ...(options.maxWidth === undefined ? {} : { maxWidth: options.maxWidth }),
    ...(options.maxHeight === undefined ? {} : { maxHeight: options.maxHeight })
  });
  return {
    async stop() {
      if (stopped) return;
      stopped = true;
      await cdp.send('Page.stopScreencast').catch(() => undefined);
      await cdp.detach().catch(() => undefined);
    }
  };
}
