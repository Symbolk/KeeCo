import { describe, expect, it } from 'vitest';
import { fitWindow, resizeWindow } from './windowGeometry';

describe('retained desktop window display bounds', () => {
  it('brings a window from a larger display fully onto a smaller viewport', () => {
    expect(
      fitWindow({ left: 928, top: 90, width: 895, height: 715 }, { width: 1000, height: 700 })
    ).toEqual({ left: 105, top: 0, width: 895, height: 700 });
  });
  it('keeps a window unchanged when its bounds still fit', () => {
    const rect = { left: 110, top: 72, width: 700, height: 500 };
    expect(fitWindow(rect, { width: 1280, height: 800 })).toEqual(rect);
  });
});

describe('window resizing', () => {
  const start = { left: 180, top: 72, width: 800, height: 480 };
  const viewport = { width: 1280, height: 800 };
  it('anchors the opposite corner when resizing northwest', () => {
    expect(resizeWindow(start, 'nw', 100, 60, viewport)).toEqual({
      left: 280,
      top: 132,
      width: 700,
      height: 420
    });
  });
  it('keeps the titlebar on screen and enforces minimum window dimensions', () => {
    expect(resizeWindow(start, 'nw', -1000, -1000, viewport)).toEqual({
      left: 0,
      top: 0,
      width: 980,
      height: 552
    });
    expect(resizeWindow(start, 'se', -1000, -1000, viewport)).toEqual({
      ...start,
      width: 480,
      height: 280
    });
    expect(resizeWindow(start, 'se', 1000, 1000, viewport)).toEqual({
      ...start,
      width: 1100,
      height: 728
    });
  });
  it('does not change the orthogonal dimension when dragging an edge', () => {
    expect(resizeWindow(start, 'e', -50, 200, viewport)).toEqual({ ...start, width: 750 });
    expect(resizeWindow(start, 'n', 200, 20, viewport)).toEqual({
      ...start,
      top: 92,
      height: 460
    });
  });
});
