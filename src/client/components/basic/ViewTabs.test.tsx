import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ViewTabs } from './ViewTabs';
afterEach(cleanup);
const items = [
  { key: 'recent', label: '最近更新' },
  { key: 'shared', label: '与我共享' }
];
function Choices({ filters = false }: { filters?: boolean }) {
  const [value, setValue] = useState('recent');
  return (
    <>
      <ViewTabs
        id="files"
        mode={filters ? 'filters' : 'tabs'}
        label="资料视图"
        value={value}
        onChange={setValue}
        items={items}
      />
      <output>{value}</output>
    </>
  );
}
it('keeps filter buttons pressed, keyboard reachable and free of nonexistent panel references', () => {
  render(<Choices filters />);
  const recent = screen.getByRole('button', { name: '最近更新' });
  const shared = screen.getByRole('button', { name: '与我共享' });
  expect(recent.getAttribute('aria-pressed')).toBe('true');
  expect(shared.getAttribute('aria-controls')).toBeNull();
  expect(shared.tabIndex).toBe(0);
  fireEvent.click(shared);
  expect(screen.getByRole('status').textContent).toBe('shared');
  expect(shared.getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(shared, { key: 'Home' });
  expect(screen.getByRole('status').textContent).toBe('recent');
  expect(document.activeElement).toBe(recent);
});
it('retains tab semantics for existing panel callers', () => {
  render(<Choices />);
  const shared = screen.getByRole('tab', { name: '与我共享' });
  expect(shared.getAttribute('aria-controls')).toBe('files-shared');
  fireEvent.click(shared);
  expect(shared.getAttribute('aria-selected')).toBe('true');
  expect(shared.getAttribute('aria-pressed')).toBeNull();
});
