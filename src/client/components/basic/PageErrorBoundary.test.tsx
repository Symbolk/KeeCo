import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageErrorBoundary, isPageModuleLoadError } from './PageErrorBoundary';
vi.mock('../../shared/telemetry/rum', () => ({ reportFrontendError: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
describe('page error recovery', () => {
  it('identifies rejected browser module imports without treating ordinary errors as stale chunks', () => {
    for (const message of [
      'Failed to fetch dynamically imported module: /assets/memory.js',
      'Importing a module script failed.',
      'Loading chunk 10 failed.',
      'error loading dynamically imported module'
    ])
      expect(isPageModuleLoadError(new Error(message))).toBe(true);
    expect(isPageModuleLoadError(new Error('Request failed with status 403'))).toBe(false);
  });
  it('recovers ordinary render errors locally and presents explicit reload for cached import failures', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let failure: Error | null = new Error('render failed');
    function Page() {
      if (failure) throw failure;
      return <p>已恢复</p>;
    }
    const view = render(
      <PageErrorBoundary>
        <Page />
      </PageErrorBoundary>
    );
    failure = null;
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(screen.getByText('已恢复')).toBeTruthy();
    failure = new Error('Failed to fetch dynamically imported module: /assets/page.js');
    view.rerender(
      <PageErrorBoundary>
        <Page />
      </PageErrorBoundary>
    );
    expect(screen.getByRole('button', { name: '重新加载页面' })).toBeTruthy();
  });
});
