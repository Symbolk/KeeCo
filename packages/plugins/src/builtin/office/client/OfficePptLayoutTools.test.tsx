import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { OfficeSession } from './useOfficeSession';
import { OfficePptAdvancedTools } from './OfficePptAdvancedTools';

afterEach(cleanup);

it('changes the current slide onto a layout stored in the presentation', () => {
  const apply = vi.fn();
  render(
    <OfficePptAdvancedTools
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
      pageWidth={9144000}
      pageHeight={5143500}
      theme=""
    />
  );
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
      theme=""
    />
  );
  expect(screen.getByRole('status').textContent).toBe('留在页上：Body 1');
});
