import { describe, expect, it } from 'vitest';
import { fitWindow } from './windowGeometry';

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
