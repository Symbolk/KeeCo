import { describe, expect, it } from 'vitest';
import { resizeReviewWindow } from './resizeGeometry';
import { uxReviewBasename } from './reviewRouting';

describe('live UX review boundaries', () => {
  it('isolates the review basename to development and the exact path segment', () => {
    expect(uxReviewBasename('/ux/settings', true)).toBe('/ux');
    expect(uxReviewBasename('/ux', true)).toBe('/ux');
    expect(uxReviewBasename('/ux/settings', false)).toBeUndefined();
    expect(uxReviewBasename('/ux-other', true)).toBeUndefined();
    expect(uxReviewBasename('/settings', true)).toBeUndefined();
  });
  const start = { left: 180, top: 72, width: 800, height: 480 };
  const viewport = { width: 1280, height: 800 };
  it('anchors the opposite corner when resizing northwest', () => {
    expect(resizeReviewWindow(start, 'nw', 100, 60, viewport)).toEqual({
      left: 280,
      top: 132,
      width: 700,
      height: 420
    });
  });
  it('keeps the titlebar on screen and enforces minimum window dimensions', () => {
    expect(resizeReviewWindow(start, 'nw', -1000, -1000, viewport)).toEqual({
      left: 0,
      top: 0,
      width: 980,
      height: 552
    });
    expect(resizeReviewWindow(start, 'se', -1000, -1000, viewport)).toEqual({
      ...start,
      width: 480,
      height: 280
    });
    expect(resizeReviewWindow(start, 'se', 1000, 1000, viewport)).toEqual({
      ...start,
      width: 1100,
      height: 728
    });
  });
  it('does not change the orthogonal dimension when dragging an edge', () => {
    expect(resizeReviewWindow(start, 'e', -50, 200, viewport)).toEqual({ ...start, width: 750 });
    expect(resizeReviewWindow(start, 'n', 200, 20, viewport)).toEqual({
      ...start,
      top: 92,
      height: 460
    });
  });
});
