import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { OfficeElement } from '@keeco/shared/api/types/office';
import { OfficePptLayers } from './OfficePptLayers';

const element = {
  elementId: 'shape-1',
  name: '标题',
  text: '标题',
  kind: 'shape'
} as OfficeElement;

it('closes the layer list when selection becomes unavailable', async () => {
  const onSelect = vi.fn();
  const props = { elements: [element], selectedIds: [], onSelect };
  const view = render(<OfficePptLayers {...props} />);

  fireEvent.click(screen.getByRole('button', { name: '全部图层' }));
  const row = await screen.findByRole('button', { name: '选择图层 标题' });

  view.rerender(<OfficePptLayers {...props} disabled />);
  expect(screen.getByRole('button', { name: '全部图层' }).getAttribute('aria-expanded')).toBe(
    'false'
  );
  expect(screen.getByRole('button', { name: '全部图层' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(row);
  expect(onSelect).not.toHaveBeenCalled();

  view.rerender(<OfficePptLayers {...props} />);
  expect(screen.getByRole('button', { name: '全部图层' }).getAttribute('aria-expanded')).toBe(
    'false'
  );
});
