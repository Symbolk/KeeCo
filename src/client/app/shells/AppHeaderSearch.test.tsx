import { readStyles } from '../../shared/test/readStyles';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppHeaderSearchProvider,
  AppHeaderSearchSlot,
  useAppCatalogSearchElevation
} from './AppHeaderSearch';

const headerSearchStyles = readStyles(resolve(process.cwd(), 'app/shells/AppHeaderSearch.css'));

let headerSearchStyleElement: HTMLStyleElement;

beforeAll(() => {
  headerSearchStyleElement = document.createElement('style');
  headerSearchStyleElement.textContent = headerSearchStyles;
  document.head.append(headerSearchStyleElement);
});

afterAll(() => {
  headerSearchStyleElement.remove();
});

function CatalogSearchHarness() {
  const [value, setValue] = useState('');
  const { elevated, anchorRef } = useAppCatalogSearchElevation({
    id: 'test-search',
    value,
    placeholder: '搜索模型',
    ariaLabel: '搜索模型',
    onChange: setValue
  });

  return (
    <div>
      <header className="app-site-header app-header-topbar">
        <div className="app-site-header-main">
          <a className="app-brand" href="/">
            Brand
          </a>
        </div>
        <AppHeaderSearchSlot />
        <div className="app-site-actions">
          <nav className="app-site-nav app-site-nav-desktop" aria-label="功能入口">
            <a href="/maas">模型</a>
          </nav>
        </div>
      </header>
      <div className="app-page-container-scrollable" data-testid="scroll-root">
        <section
          ref={anchorRef}
          data-testid="search-anchor"
          className={elevated ? 'maas-filter-elevated' : undefined}
          aria-label="页面搜索区"
        >
          <div aria-hidden={elevated || undefined}>
            <input
              aria-label="搜索模型"
              placeholder="搜索模型"
              value={value}
              tabIndex={elevated ? -1 : undefined}
              onChange={(event) => setValue(event.target.value)}
            />
          </div>
        </section>
        <div style={{ height: 1200 }}>content</div>
      </div>
    </div>
  );
}

function DelayedCatalogSearchHarness() {
  const [value, setValue] = useState('');
  const [showAnchor, setShowAnchor] = useState(false);
  const { elevated, anchorRef } = useAppCatalogSearchElevation({
    id: 'delayed-test-search',
    value,
    placeholder: '搜索模型',
    ariaLabel: '搜索模型',
    onChange: setValue
  });

  return (
    <div>
      <header className="app-site-header app-header-topbar">
        <div className="app-site-header-main">
          <a className="app-brand" href="/">
            Brand
          </a>
        </div>
        <AppHeaderSearchSlot />
        <div className="app-site-actions">
          <nav className="app-site-nav app-site-nav-desktop" aria-label="功能入口">
            <a href="/maas">模型</a>
          </nav>
        </div>
      </header>
      <button type="button" onClick={() => setShowAnchor(true)}>
        显示搜索区
      </button>
      <div className="app-page-container-scrollable" data-testid="delayed-scroll-root">
        {showAnchor ? (
          <section
            ref={anchorRef}
            data-testid="delayed-search-anchor"
            className={elevated ? 'maas-filter-elevated' : undefined}
            aria-label="延迟页面搜索区"
          >
            <input
              aria-label="搜索模型"
              placeholder="搜索模型"
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </section>
        ) : null}
        <div style={{ height: 1200 }}>content</div>
      </div>
    </div>
  );
}

function stubRect(el: Element, rect: Partial<DOMRect>) {
  (el as HTMLElement).getBoundingClientRect = () =>
    ({
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON() {
        return {};
      },
      ...rect
    }) as DOMRect;
}

describe('AppHeaderSearch', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    });
    document.documentElement.style.setProperty('--app-header-height', '64px');
  });

  it('elevates search into the header after scroll when room exists', async () => {
    render(
      <AppHeaderSearchProvider>
        <CatalogSearchHarness />
      </AppHeaderSearchProvider>
    );

    expect(document.querySelector('.app-header-search')).toBeNull();
    expect(screen.getByRole('textbox', { name: '搜索模型' })).toBeTruthy();

    stubRect(document.querySelector('.app-brand') as Element, {
      left: 0,
      right: 120,
      width: 120,
      height: 40
    });
    stubRect(document.querySelector('.app-site-nav-desktop') as Element, {
      left: 520,
      right: 760,
      width: 240,
      height: 40
    });
    stubRect(screen.getByTestId('search-anchor'), {
      top: -20,
      bottom: -20,
      width: 300
    });

    fireEvent.scroll(screen.getByTestId('scroll-root'));

    await waitFor(() => {
      expect(document.querySelector('.app-header-search')).toBeTruthy();
    });
    expect(document.querySelector('.app-header-search-slot-active')).toBeTruthy();
  });

  it('does not elevate when the header gap is too narrow', async () => {
    render(
      <AppHeaderSearchProvider>
        <CatalogSearchHarness />
      </AppHeaderSearchProvider>
    );

    stubRect(document.querySelector('.app-brand') as Element, {
      left: 0,
      right: 200,
      width: 200,
      height: 40
    });
    stubRect(document.querySelector('.app-site-nav-desktop') as Element, {
      left: 280,
      right: 520,
      width: 240,
      height: 40
    });
    stubRect(screen.getByTestId('search-anchor'), {
      top: -40,
      bottom: -40,
      width: 300
    });

    fireEvent.scroll(screen.getByTestId('scroll-root'));

    await waitFor(() => {
      expect(document.querySelector('.app-header-search')).toBeNull();
    });
    expect(screen.getByRole('textbox', { name: '搜索模型' })).toBeTruthy();
  });

  it('elevates after the page search anchor mounts later', async () => {
    render(
      <AppHeaderSearchProvider>
        <DelayedCatalogSearchHarness />
      </AppHeaderSearchProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: '显示搜索区' }));

    stubRect(document.querySelector('.app-brand') as Element, {
      left: 0,
      right: 120,
      width: 120,
      height: 40
    });
    stubRect(document.querySelector('.app-site-nav-desktop') as Element, {
      left: 520,
      right: 760,
      width: 240,
      height: 40
    });
    stubRect(screen.getByTestId('delayed-search-anchor'), {
      top: -20,
      bottom: -20,
      width: 300
    });

    fireEvent.scroll(screen.getByTestId('delayed-scroll-root'));

    await waitFor(() => {
      expect(document.querySelector('.app-header-search')).toBeTruthy();
    });
  });
});
