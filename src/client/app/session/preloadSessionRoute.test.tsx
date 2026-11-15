import { Suspense, useLayoutEffect } from 'react';
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { preloadSessionRoute, sessionPageRoute } from './preloadSessionRoute';

const chunk = vi.hoisted(() => {
  let resolve!: () => void;
  const promise = new Promise<void>((ready) => {
    resolve = ready;
  });
  return { promise, resolve };
});
vi.mock('../shells/AppLayout', () => ({ default: () => null }));
vi.mock('./SessionLayout', () => ({ default: () => null }));
vi.mock('./SessionPage', async () => {
  await chunk.promise;
  return { default: () => <textarea aria-label="会话输入框" /> };
});

it('keeps the sending composer mounted until the session can render on its first frame', async () => {
  const fallbackMounted = vi.fn();
  function Fallback() {
    useLayoutEffect(() => {
      fallbackMounted();
    }, []);
    return null;
  }
  const router = createMemoryRouter([
    { path: '/', element: <textarea aria-label="首页输入框" /> },
    {
      path: '/session/:id',
      loader: preloadSessionRoute,
      element: (
        <Suspense fallback={<Fallback />}>
          <sessionPageRoute.Component />
        </Suspense>
      )
    }
  ]);
  render(<RouterProvider router={router} />);
  let navigation: Promise<void>;
  await act(async () => {
    navigation = router.navigate('/session/first');
  });
  expect(screen.getByRole('textbox', { name: '首页输入框' })).toBeTruthy();
  await act(async () => {
    chunk.resolve();
    await navigation;
  });
  expect(screen.getByRole('textbox', { name: '会话输入框' })).toBeTruthy();
  expect(fallbackMounted).not.toHaveBeenCalled();
});
