import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import {
  readMessageAppendMode,
  setMessageAppendMode,
  useMessageAppendMode
} from './messageAppendMode';

afterEach(() => {
  cleanup();
  localStorage.clear();
});
function Probe({ user = 'a' }: { user?: string }) {
  const [mode] = useMessageAppendMode(user);
  return <span>{mode}</span>;
}
it('defaults to queue, updates mounted sessions, survives remount and isolates users', () => {
  const view = render(<Probe />);
  expect(screen.getByText('queue')).toBeTruthy();
  act(() => setMessageAppendMode('immediate', 'a'));
  expect(screen.getByText('immediate')).toBeTruthy();
  view.unmount();
  const next = render(<Probe />);
  expect(screen.getByText('immediate')).toBeTruthy();
  next.rerender(<Probe user="b" />);
  expect(screen.getByText('queue')).toBeTruthy();
  expect(readMessageAppendMode('a')).toBe('immediate');
});
it('synchronizes preference changes from another tab', () => {
  render(<Probe />);
  act(() => {
    localStorage.setItem('keeco.message-append-mode.v1:a', 'immediate');
    window.dispatchEvent(new StorageEvent('storage'));
  });
  expect(screen.getByText('immediate')).toBeTruthy();
});
