import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sidebarStyles = readFileSync(resolve(__dirname, 'AppSidebar.css'), 'utf8');

describe('AppSidebar compact layout', () => {
  it('opens as a floating pane that translates the content and blocks interaction', () => {
    const compactStart = sidebarStyles.indexOf('@media (max-width: 720px)');
    expect(compactStart).toBeGreaterThan(-1);
    const compactLayout = sidebarStyles.slice(compactStart);

    expect(compactLayout).toMatch(/position:\s*fixed/);
    expect(compactLayout).toMatch(
      /transform:\s*translateX\(\s*var\(--app-mobile-sidebar-width\)\s*\)/
    );
    expect(compactLayout).toMatch(/app-mobile-nav-dismiss/);
    expect(compactLayout).toMatch(/pointer-events:\s*none/);
    expect(compactLayout).not.toMatch(/flex-basis:\s*var\(--app-app-sidebar-width\)/);
    expect(compactLayout).toMatch(/\.app-app-sidebar-logo[\s\S]*display:\s*none/);
  });

  it('keeps the brand lockup and compact mark in the desktop sidebar chrome', () => {
    const compactStart = sidebarStyles.indexOf('@media (max-width: 720px)');
    const desktopLayout = sidebarStyles.slice(0, compactStart);

    expect(desktopLayout).toMatch(/\.app-app-sidebar-mark-well/);
    expect(desktopLayout).toMatch(/\.app-app-sidebar-mark/);
    expect(desktopLayout).toMatch(/\.app-app-sidebar-lockup-light/);
    expect(desktopLayout).toMatch(/\.app-app-sidebar-lockup-dark/);
    expect(desktopLayout).toMatch(/\.app-app-sidebar-logo\s*\{\s*display:\s*inline-flex/);
  });
});
