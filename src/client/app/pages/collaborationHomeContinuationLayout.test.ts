import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  countFittingHomeContinuationItems,
  measureHomeContinuationCapacity,
  parseCssGridColumnCount
} from './collaborationHomeContinuationLayout';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('home continuation capacity', () => {
  it('reads specified and computed CSS grid column counts', () => {
    expect(parseCssGridColumnCount('repeat(3, minmax(0, 1fr))')).toBe(3);
    expect(parseCssGridColumnCount('minmax(0px, 1fr) minmax(0px, 1fr) minmax(0px, 1fr)')).toBe(3);
    expect(parseCssGridColumnCount('minmax(0px, 1fr) minmax(0px, 1fr)')).toBe(2);
    expect(parseCssGridColumnCount('1fr')).toBe(1);
    expect(parseCssGridColumnCount('')).toBe(3);
  });

  it('keeps only complete rows that fit the remaining height', () => {
    expect(
      countFittingHomeContinuationItems({
        availableHeight: 104,
        cardHeight: 104,
        gap: 14,
        columns: 3
      })
    ).toBe(3);
    expect(
      countFittingHomeContinuationItems({
        availableHeight: 200,
        cardHeight: 104,
        gap: 14,
        columns: 3
      })
    ).toBe(3);
    expect(
      countFittingHomeContinuationItems({
        availableHeight: 222,
        cardHeight: 104,
        gap: 14,
        columns: 3
      })
    ).toBe(6);
    expect(
      countFittingHomeContinuationItems({
        availableHeight: 90,
        cardHeight: 104,
        gap: 14,
        columns: 3
      })
    ).toBe(0);
  });

  it('measures remaining grid height from the live section', () => {
    const section = document.createElement('section');
    const header = document.createElement('header');
    const grid = document.createElement('div');
    const card = document.createElement('a');
    grid.className = 'collaboration-home-task-grid';
    card.className = 'collaboration-home-task';
    grid.append(card);
    section.append(header, grid);
    document.body.append(section);
    Object.defineProperty(grid, 'clientHeight', { configurable: true, value: 222 });
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
      height: 104,
      width: 320,
      top: 0,
      left: 0,
      bottom: 104,
      right: 320,
      x: 0,
      y: 0,
      toJSON() {
        return {};
      }
    });
    const original = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      if (element === grid) {
        return {
          gridTemplateColumns: 'minmax(0px, 1fr) minmax(0px, 1fr) minmax(0px, 1fr)',
          rowGap: '14px',
          gap: '14px'
        } as CSSStyleDeclaration;
      }
      if (element === header) {
        return { marginBottom: '17px' } as CSSStyleDeclaration;
      }
      return original(element);
    });

    expect(measureHomeContinuationCapacity(section)).toBe(6);
  });
});
