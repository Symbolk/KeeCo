import { expect, it } from 'vitest';
import { officeTextPatch } from './officeTextPatch';

it('keeps unchanged prefix/suffix outside the style-changing range', () => {
  expect(officeTextPatch('保留原字体正文和尾部', '保留原字体新正文和尾部')).toEqual({
    range: { startScalar: 5, endScalar: 5 },
    expectedText: '',
    text: '新'
  });
});
it('uses Unicode scalars and never splits a grapheme cluster', () => {
  expect(officeTextPatch('A👩‍💻B', 'A👨‍💻B')).toEqual({
    range: { startScalar: 1, endScalar: 4 },
    expectedText: '👩‍💻',
    text: '👨‍💻'
  });
  expect(officeTextPatch('é', 'e')).toEqual({
    range: { startScalar: 0, endScalar: 2 },
    expectedText: 'é',
    text: 'e'
  });
});
