import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalProjectAccess } from './ExternalProjectAccess';

afterEach(cleanup);
it('opens the shared consent flow from one entry and reflects existing authorization', () => {
  const open = vi.fn();
  const view = render(<ExternalProjectAccess authorized={false} onOpen={open} />);
  fireEvent.click(screen.getByRole('button', { name: '授权并继续' }));
  expect(open).toHaveBeenCalledOnce();
  view.rerender(<ExternalProjectAccess authorized onOpen={open} />);
  expect(screen.getByRole('button', { name: '管理授权' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});
