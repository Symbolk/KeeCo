import { expect, it } from 'vitest';
import { pptAlignBounds, type PptAlignBounds } from './OfficePptAlign';

const box = (xEmu: number, yEmu: number, cxEmu = 1_000_000, cyEmu = 500_000): PptAlignBounds => ({
  xEmu,
  yEmu,
  cxEmu,
  cyEmu
});

it('aligns edges to the union of the selection without resizing', () => {
  const members = [box(100, 100), box(600, 900)];
  expect(pptAlignBounds(members, 1, 'left')).toEqual(box(100, 900));
  expect(pptAlignBounds(members, 0, 'right')).toEqual(box(600, 100));
  expect(pptAlignBounds(members, 1, 'top')).toEqual(box(600, 100));
  expect(pptAlignBounds(members, 0, 'bottom')).toEqual(box(100, 900));
});

it('centres each object on the selection midline', () => {
  const members = [box(0, 0, 1_000_000, 500_000), box(2_000_000, 0, 1_000_000, 500_000)];
  // Union spans x 0..3,000,000; a 1,000,000-wide box centres at 1,000,000.
  expect(pptAlignBounds(members, 1, 'center').xEmu).toBe(1_000_000);
  expect(pptAlignBounds(members, 0, 'middle').yEmu).toBe(0);
});

it('distributes interior objects by equal gaps while anchoring the extremes', () => {
  const members = [box(0, 0), box(500_000, 0), box(3_000_000, 0)];
  const bases = members.map((_, index) => pptAlignBounds(members, index, 'distribute-horizontal'));
  expect(bases[0]!.xEmu).toBe(0);
  expect(bases[2]!.xEmu).toBe(3_000_000);
  // Span 0..4,000,000 minus three 1,000,000 boxes leaves 1,000,000 over two gaps.
  expect(bases[1]!.xEmu).toBe(1_500_000);
});

it('leaves a lone object untouched', () => {
  const single = box(700, 700);
  expect(pptAlignBounds([single], 0, 'left')).toEqual(single);
});
