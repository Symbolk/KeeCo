import { expect, it } from 'vitest';
import { validateOutline } from '../../packages/plugins/src/builtin/office/service/src/generation.js';

it('rejects destructive or repeated targets before saving a preserved template outline', () => {
  const outline = {
    title: 'Template task',
    designMode: 'preserveTemplate' as const,
    pages: [{ title: 'First', purpose: 'Facts', templateSlideId: 'slide1' }]
  };
  expect(() => validateOutline(outline, ['slide1'])).not.toThrow();
  expect(() => validateOutline({ ...outline, replaceExisting: true }, ['slide1'])).toThrow(
    'replaceExisting'
  );
  expect(() =>
    validateOutline(
      { ...outline, pages: [...outline.pages, { ...outline.pages[0]!, title: 'Second' }] },
      ['slide1']
    )
  ).toThrow('不同的 templateSlideId');
});
