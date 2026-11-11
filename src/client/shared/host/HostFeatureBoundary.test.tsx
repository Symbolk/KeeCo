import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../auth/AuthContext';
import { HostFeatureBoundary } from '@keeco/components/advanced/HostFeatureBoundary';

afterEach(cleanup);
it('does not mount unavailable features and restores the same component when assembly changes', () => {
  const query = vi.fn();
  function Resource() {
    query();
    return <div>resource</div>;
  }
  const renderFeature = (unavailableFeatures: string[]) => (
    <AuthContext.Provider value={{ user: { unavailableFeatures } } as AuthContextValue}>
      <HostFeatureBoundary feature="knowledge">
        <Resource />
      </HostFeatureBoundary>
    </AuthContext.Provider>
  );
  const view = render(renderFeature(['knowledge']));
  expect(screen.getByText('当前入口不可用。')).toBeTruthy();
  expect(query).not.toHaveBeenCalled();
  view.rerender(renderFeature([]));
  expect(screen.getByText('resource')).toBeTruthy();
  expect(query).toHaveBeenCalledTimes(1);
});
