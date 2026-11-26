import { expect, it } from 'vitest';
import { applyWordFormatChange, wordStyleChoices, wordTextStyle } from './OfficeWordStyle';

it('labels the built-in styles and always offers both list styles', () => {
  const choices = wordStyleChoices([
    { id: 'Normal', name: 'Normal' },
    { id: 'Heading1', name: 'heading 1' }
  ]);
  expect(choices).toEqual([
    { id: 'Normal', label: '正文' },
    { id: 'Heading1', label: '标题 1' },
    { id: 'ListBullet', label: '项目符号列表' },
    { id: 'ListNumber', label: '编号列表' }
  ]);
});

it('keeps a document style name that has no built-in label', () => {
  expect(wordStyleChoices([{ id: 'ThemeQuote', name: '引用样式' }])).toEqual([
    { id: 'ThemeQuote', label: '引用样式' },
    { id: 'ListBullet', label: '项目符号列表' },
    { id: 'ListNumber', label: '编号列表' }
  ]);
});

it('never offers the same style twice', () => {
  const choices = wordStyleChoices([
    { id: 'ListBullet', name: '项目符号列表' },
    { id: 'Normal', name: 'Normal' },
    { id: 'Normal', name: '正文' }
  ]);
  expect(choices.map((choice) => choice.id)).toEqual(['ListBullet', 'Normal', 'ListNumber']);
});

it('falls back to the built-in styles when the document declares none', () => {
  expect(wordStyleChoices([]).map((choice) => choice.id)).toEqual([
    'Normal',
    'Title',
    'Heading1',
    'Heading2',
    'Heading3',
    'ListBullet',
    'ListNumber'
  ]);
});

it('restores inherited color on textColor none, keeps shading none explicit, and omits raw none from CSS', () => {
  const inherited = { textColor: '#224466', shading: '#FFEEAA' };
  const format = { textColor: '#FF0000', shading: '#00FF00' };
  applyWordFormatChange(format, { textColor: 'none', shading: 'none' }, inherited);
  expect(format).toEqual({ textColor: '#224466', shading: 'none' });

  const plain = { textColor: '#FF0000', shading: '#00FF00' };
  applyWordFormatChange(plain, { textColor: 'none', shading: 'none' }, {});
  expect(plain).toEqual({ shading: 'none' });

  expect(wordTextStyle({ textColor: 'none', shading: 'none' })).toMatchObject({
    color: undefined,
    backgroundColor: undefined
  });
});
