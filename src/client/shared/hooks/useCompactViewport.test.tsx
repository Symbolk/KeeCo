import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useCompactViewport } from './useCompactViewport';

function Probe() {
  return <output>{useCompactViewport() ? 'mobile' : 'desktop'}</output>;
}
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('follows viewport changes while ignoring retired style preferences and device identity', () => {
  localStorage.setItem('keeco.desktop.appearance.v1', '{"desktop":"macos","mobile":"ios"}');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone)');
  const readStorage = vi.spyOn(Storage.prototype, 'getItem');
  const query = Object.assign(new EventTarget(), { matches: false });
  const remove = vi.spyOn(query, 'removeEventListener');
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => query)
  );
  const view = render(<Probe />);
  expect(screen.getByText('desktop')).toBeTruthy();
  act(() => {
    query.matches = true;
    query.dispatchEvent(new Event('change'));
  });
  expect(screen.getByText('mobile')).toBeTruthy();
  act(() => {
    query.matches = false;
    query.dispatchEvent(new Event('change'));
  });
  expect(screen.getByText('desktop')).toBeTruthy();
  expect(readStorage).not.toHaveBeenCalled();
  expect(document.documentElement.hasAttribute('data-system-style')).toBe(false);
  view.unmount();
  expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
});

it('uses desktop layout when media queries are unavailable', () => {
  vi.stubGlobal('matchMedia', undefined);
  render(<Probe />);
  expect(screen.getByText('desktop')).toBeTruthy();
});
