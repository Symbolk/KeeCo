import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { OfficeSession } from './useOfficeSession';
import { OfficePptAdvancedTools, OfficePptPageActions } from './OfficePptAdvancedTools';

afterEach(cleanup);

it('explains the page actions on hover and changes the current slide layout', async () => {
  const apply = vi.fn();
  render(
    <OfficePptPageActions
      session={
        {
          apply,
          values: {},
          document: {
            result: {
              inspect: {
                layouts: ['cover', 'agenda', 'bullets', 'columns', 'comparison', 'end']
              }
            }
          }
        } as unknown as OfficeSession
      }
      slide={{ slideId: 'slide-1', elements: [], layout: 'bullets' }}
    />
  );
  const layout = screen.getByRole('combobox', { name: '本页版式' });
  const insert = screen.getByRole('combobox', { name: '新建幻灯片版式' });
  fireEvent.mouseEnter(layout.closest('.office-ribbon-group')!);
  expect(await screen.findByText('切换当前幻灯片的版式')).toBeTruthy();
  fireEvent.mouseLeave(layout.closest('.office-ribbon-group')!);
  fireEvent.mouseEnter(insert.closest('.office-ribbon-group')!);
  expect(await screen.findByText('选择版式，在当前幻灯片后新建一页')).toBeTruthy();
  fireEvent.mouseLeave(insert.closest('.office-ribbon-group')!);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '本页版式' }));
  fireEvent.click(screen.getByText('对比'));
  expect(apply).toHaveBeenCalledWith(expect.stringMatching(/^layout:/), [
    { type: 'setSlideLayout', slideId: 'slide-1', layout: 'comparison' }
  ]);
});

it('shows shapes that stayed on the page after a layout change', () => {
  render(
    <OfficePptAdvancedTools
      session={
        {
          apply: vi.fn(),
          values: {},
          layoutNotice: '留在页上：Body 1',
          document: { result: { inspect: { layouts: ['cover', 'section'] } } }
        } as unknown as OfficeSession
      }
      slide={{ slideId: 'slide-1', elements: [], layout: 'cover' }}
      pageWidth={9144000}
      pageHeight={5143500}
    />
  );
  expect(screen.getByRole('status').textContent).toBe('留在页上：Body 1');
});

it('opens the outline after the layout control and navigates to a slide', async () => {
  const onSelectSlide = vi.fn();
  const slides = [
    { slideId: 'slide-1', elements: [], layout: 'cover' },
    { slideId: 'slide-2', elements: [], layout: 'bullets' }
  ];
  render(
    <OfficePptPageActions
      session={
        {
          apply: vi.fn(),
          document: { result: { inspect: { layouts: ['cover', 'bullets'] } } }
        } as unknown as OfficeSession
      }
      slide={slides[0]}
      slides={slides}
      onSelectSlide={onSelectSlide}
    />
  );
  const outline = screen.getByRole('button', { name: '大纲' });
  const layout = screen.getByRole('combobox', { name: '本页版式' });
  expect(layout.compareDocumentPosition(outline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole('navigation', { name: '幻灯片大纲' })).toBeNull();
  fireEvent.click(outline);
  const navigation = await screen.findByRole('navigation', { name: '幻灯片大纲' });
  expect(navigation.querySelector('[aria-current="page"]')?.textContent).toContain('1.');
  fireEvent.click(screen.getByRole('button', { name: '2. 幻灯片' }));
  expect(onSelectSlide).toHaveBeenCalledWith(1);
  expect(outline.getAttribute('aria-expanded')).toBe('false');
});
