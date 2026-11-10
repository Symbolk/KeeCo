import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageErrorBoundary, isPageModuleLoadError } from './PageErrorBoundary';
vi.mock('../../shared/telemetry/rum', () => ({ reportFrontendError: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  vi.restoreAllMocks();
});
describe('page error recovery', () => {
  it('clears a failed page on navigation without remounting healthy page state', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    function Broken(): never {
      throw new Error('render failed');
    }
    const view = render(
      <PageErrorBoundary resetKey="broken">
        <Broken />
      </PageErrorBoundary>
    );
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
    view.rerender(
      <PageErrorBoundary resetKey="healthy">
        <input aria-label="草稿" defaultValue="" />
      </PageErrorBoundary>
    );
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '保留输入' } });
    view.rerender(
      <PageErrorBoundary resetKey="next-location">
        <input aria-label="草稿" defaultValue="" />
      </PageErrorBoundary>
    );
    expect(screen.getByRole('textbox')).toBe(input);
    expect(input.value).toBe('保留输入');
  });
  it('identifies rejected browser module imports without treating ordinary errors as stale chunks', () => {
    for (const message of [
      'Failed to fetch dynamically imported module: /assets/memory.js',
      'Importing a module script failed.',
      'Loading chunk 10 failed.',
      'Loading CSS chunk 10 failed.',
      'Unable to preload CSS for /assets/ApplicationsWindow-sh8h0Vir.css',
      'error loading dynamically imported module'
    ])
      expect(isPageModuleLoadError(new Error(message))).toBe(true);
    expect(isPageModuleLoadError(new Error('Request failed with status 403'))).toBe(false);
  });
  it('reloads the document on explicit retry after a Vite CSS preload failure', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    function Page(): never {
      throw new Error('Unable to preload CSS for /assets/ApplicationsWindow-sh8h0Vir.css');
    }
    render(
      <PageErrorBoundary pageLabel="全部应用">
        <Page />
      </PageErrorBoundary>
    );
    const reload = vi.fn();
    vi.stubGlobal(
      'window',
      new Proxy(window, {
        get: (target, key) => (key === 'location' ? { reload } : Reflect.get(target, key, target))
      })
    );
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '重新加载页面' }));
    expect(reload).toHaveBeenCalledTimes(1);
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
