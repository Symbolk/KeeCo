import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ConfigProvider, theme as antdTheme } from 'antd';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CollaborationThemeProvider } from './CollaborationThemeProvider';
import { collaborationExperienceTheme } from './collaborationExperienceTheme';

afterEach(cleanup);

function PrimaryProbe({ scope = 'collaboration' }: { scope?: string }) {
  const { token } = antdTheme.useToken();
  return (
    <>
      <span data-testid={`${scope}-primary`}>{token.colorPrimary}</span>
      <span data-testid={`${scope}-surface`}>{token.colorBgContainer}</span>
      <span data-testid={`${scope}-text`}>{token.colorText}</span>
    </>
  );
}

describe('collaboration theme follows the app palette', () => {
  it('does not ship a private color token set', () => {
    expect(collaborationExperienceTheme.algorithm).toBeUndefined();
    expect(JSON.stringify(collaborationExperienceTheme)).not.toMatch(/#7655b5|#65439f|#f3eef9/i);
  });

  it('inherits the parent ConfigProvider primary color', () => {
    render(
      <ConfigProvider theme={{ token: { colorPrimary: '#0369a1' } }}>
        <CollaborationThemeProvider>
          <PrimaryProbe />
        </CollaborationThemeProvider>
      </ConfigProvider>
    );

    expect(screen.getByTestId('collaboration-primary').textContent?.toLowerCase()).toBe('#0369a1');
  });

  it('maps collaboration surface aliases from the app chrome instead of overriding it', () => {
    const experienceCss = readFileSync(resolve(__dirname, 'CollaborationExperience.css'), 'utf8');
    const tokenBlock = experienceCss.slice(
      experienceCss.indexOf('.collaboration-experience-home:not(.agent-home-page-experience)'),
      experienceCss.indexOf('.app-site-shell:has')
    );

    expect(tokenBlock).toMatch(/--coll-accent:\s*var\(--app-primary\)/);
    expect(tokenBlock).not.toMatch(/--app-primary\s*:/);
    expect(tokenBlock).not.toMatch(/#7655b5|#65439f/i);
  });

  it('updates the accent and readable surfaces when switching from light to custom dark', () => {
    const view = render(
      <ConfigProvider
        theme={{
          token: { colorPrimary: '#0369a1', colorBgContainer: '#ffffff', colorText: '#334155' }
        }}
      >
        <CollaborationThemeProvider>
          <PrimaryProbe />
        </CollaborationThemeProvider>
      </ConfigProvider>
    );

    view.rerender(
      <ConfigProvider
        theme={{
          algorithm: antdTheme.darkAlgorithm,
          token: { colorPrimary: '#4ade80', colorBgContainer: '#111827', colorText: '#e2e8f0' }
        }}
      >
        <PrimaryProbe scope="app" />
        <CollaborationThemeProvider>
          <PrimaryProbe />
        </CollaborationThemeProvider>
      </ConfigProvider>
    );

    // Dark mode derives a display color from the supplied base; inherit that resolved color.
    expect(screen.getByTestId('collaboration-primary').textContent).toBe(
      screen.getByTestId('app-primary').textContent
    );
    expect(screen.getByTestId('collaboration-primary').textContent?.toLowerCase()).not.toBe(
      '#0369a1'
    );
    expect(screen.getByTestId('collaboration-surface').textContent?.toLowerCase()).toBe('#111827');
    expect(screen.getByTestId('collaboration-text').textContent?.toLowerCase()).toBe('#e2e8f0');
  });

  it('keeps the page scene themeable without an opaque light bitmap or blend overlay', () => {
    const css = readFileSync(resolve(__dirname, 'CollaborationExperience.css'), 'utf8');

    expect(css).not.toMatch(/(?:home|collaboration)-scene-background\.png/);
    expect(css).not.toContain('mix-blend-mode');
    expect(css).toMatch(/var\(--app-bg\)\s*!important/);
    expect(css).toMatch(/mask:\s*url\('\/collaboration\/theme-flow\.svg'\)/);
    expect(css).toMatch(/--collaboration-scene-glow:\s*color-mix\(in srgb, var\(--app-primary\)/);
  });
});
