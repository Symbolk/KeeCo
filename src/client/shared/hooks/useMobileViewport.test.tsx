import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useMobileViewport } from './useMobileViewport';

function Probe({ mobile = true }: { mobile?: boolean }) {
  useMobileViewport(mobile);
  return null;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('fits the keyboard viewport, ignores pinch zoom, and restores document styles', () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerHeight', 800);
  const { rerender } = render(<Probe />);
  const style = document.documentElement.style;
  expect(style.getPropertyValue('--mobile-viewport-height')).toBe('800px');
  act(() => {
    viewport.height = 440;
    viewport.offsetTop = 20;
    viewport.dispatchEvent(new Event('resize'));
  });
  expect(style.getPropertyValue('--mobile-viewport-height')).toBe('440px');
  expect(style.getPropertyValue('--mobile-keyboard-inset')).toBe('340px');
  act(() => {
    viewport.scale = 2;
    viewport.height = 220;
    viewport.dispatchEvent(new Event('scroll'));
  });
  expect(style.getPropertyValue('--mobile-viewport-height')).toBe('440px');
  rerender(<Probe mobile={false} />);
  expect(style.getPropertyValue('--mobile-viewport-height')).toBe('');
  expect(style.getPropertyValue('--mobile-keyboard-inset')).toBe('');
  act(() => {
    viewport.scale = 1;
    viewport.dispatchEvent(new Event('resize'));
  });
  expect(style.getPropertyValue('--mobile-viewport-height')).toBe('');
});

it('uses CSS viewport units when VisualViewport is unavailable', () => {
  vi.stubGlobal('visualViewport', undefined);
  render(<Probe />);
  expect(document.documentElement.style.getPropertyValue('--mobile-viewport-height')).toBe('');
});

it('recovers the composer height when the keyboard closes while focus zoom persists', () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerHeight', 800);
  render(<Probe />);
  const style = document.documentElement.style;
  act(() => {
    viewport.height = 400;
    viewport.dispatchEvent(new Event('resize'));
    viewport.scale = 1.25;
    viewport.height = 320;
    viewport.offsetTop = 120;
    viewport.dispatchEvent(new Event('resize'));
  });
  expect(style.getPropertyValue('--mobile-viewport-height')).toBe('400px');
  expect(style.getPropertyValue('--mobile-keyboard-inset')).toBe('400px');
  act(() => {
    viewport.height = 640;
    viewport.dispatchEvent(new Event('resize'));
  });
  expect(style.getPropertyValue('--mobile-viewport-height')).toBe('800px');
  expect(style.getPropertyValue('--mobile-keyboard-inset')).toBe('0px');
  expect(style.getPropertyValue('--mobile-viewport-top')).toBe('0px');
});

it('tracks keyboard panning and reopening without accepting transient zero heights', () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerHeight', 800);
  const { unmount } = render(<Probe />);
  const style = document.documentElement.style;
  act(() => {
    viewport.height = 350;
    viewport.offsetTop = 180;
    viewport.dispatchEvent(new Event('scroll'));
  });
  expect(style.getPropertyValue('--mobile-viewport-top')).toBe('180px');
  expect(style.getPropertyValue('--mobile-viewport-height')).toBe('350px');
  act(() => {
    viewport.height = 0;
    viewport.dispatchEvent(new Event('resize'));
  });
  expect(style.getPropertyValue('--mobile-viewport-height')).toBe('350px');
  act(() => {
    viewport.height = 800;
    viewport.offsetTop = 0;
    viewport.dispatchEvent(new Event('resize'));
  });
  expect(style.getPropertyValue('--mobile-viewport-top')).toBe('0px');
  expect(style.getPropertyValue('--mobile-keyboard-inset')).toBe('0px');
  unmount();
  expect(style.getPropertyValue('--mobile-viewport-top')).toBe('');
});
