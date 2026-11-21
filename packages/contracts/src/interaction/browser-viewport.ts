import { z } from 'zod';

/** Live viewing has a separate pixel budget from model observations. */
export const BROWSER_FRAME_MAX_EDGE_PX = 4096;
/** Bound capture/storage churn while keeping typing visible at up to 10 fps. */
export const BROWSER_FRAME_INTERVAL_MS = 100;
/** Sample the mouse independently of how fast a viewer can decode new pictures. */
export const BROWSER_DRAG_INPUT_INTERVAL_MS = 1000 / 60;
export const BROWSER_DRAG_FRAME_INTERVAL_MS = 1000 / 30;

export const browserViewportSchema = z.strictObject({
  width: z.number().int().min(1).max(BROWSER_FRAME_MAX_EDGE_PX),
  height: z.number().int().min(1).max(BROWSER_FRAME_MAX_EDGE_PX),
  deviceScaleFactor: z.number().min(1).max(3)
});

export type BrowserViewport = z.infer<typeof browserViewportSchema>;
