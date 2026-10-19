import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  desktopPreferencesKey,
  detectSystemStyle,
  isDesktopHome,
  parseDesktopPreferences,
  resolveDesktopStyle,
  setDesktopPreferences,
  useDesktopStyle
} from './preferences';
import {
  createSystemAppearanceTheme,
  mergeSystemComponents
} from '@keeco/components/basic/systemAppearanceTheme';
import { useSystemAppearance } from './useSystemAppearance';

let compact = false;
let viewportListener: (() => void) | undefined;
const removeListener = vi.fn();
beforeEach(() => {
  compact = false;
  window.localStorage.clear();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: compact,
      addEventListener: (_: string, listener: () => void) => {
        viewportListener = listener;
      },
      removeEventListener: removeListener
    }))
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Probe() {
  const { style, setPreferences } = useSystemAppearance();
  return (
    <>
      <output>{style}</output>
      <button onClick={() => setPreferences({ desktop: 'windows', mobile: 'android' })}>
        切换
      </button>
    </>
  );
}

describe('system appearance preferences', () => {
  it.each([
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X)', 'MacIntel', 0, 'macos'],
    ['Mozilla/5.0 (Windows NT 10.0)', 'Win32', 0, 'windows'],
    ['Mozilla/5.0 (Linux; Android 15)', 'Linux', 5, 'android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS)', 'iPhone', 5, 'ios'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X)', 'MacIntel', 5, 'ios'],
    ['Mozilla/5.0 (X11; Linux)', 'Linux x86_64', 0, 'windows']
  ])('detects %s', (ua, platform, touch, expected) => {
    expect(detectSystemStyle(ua, platform, touch)).toBe(expected);
  });
  it('defaults safely with corrupt or cross-device settings', () => {
    for (const value of [null, 'broken', 'null', '{"desktop":"ios","mobile":"windows"}']) {
      expect(parseDesktopPreferences(value)).toEqual({ desktop: 'web', mobile: 'system' });
    }
  });
  it('keeps mobile and desktop choices independent and treats tablets as mobile', () => {
    const prefs = { desktop: 'windows', mobile: 'android' } as const;
    expect(resolveDesktopStyle(prefs, 'macos')).toBe('windows');
    expect(resolveDesktopStyle(prefs, 'ios')).toBe('android');
    expect(resolveDesktopStyle({ desktop: 'system', mobile: 'system' }, 'macos')).toBe('macos');
  });
  it('uses the mobile preference in compact viewports without overwriting the desktop choice', () => {
    const prefs = { desktop: 'windows', mobile: 'ios' } as const;
    expect(resolveDesktopStyle(prefs, 'windows', true)).toBe('ios');
    expect(resolveDesktopStyle(prefs, 'windows', false)).toBe('windows');
    expect(resolveDesktopStyle({ desktop: 'web', mobile: 'system' }, 'macos', true)).toBe('ios');
    expect(resolveDesktopStyle({ desktop: 'web', mobile: 'system' }, 'windows', true)).toBe(
      'android'
    );
    expect(resolveDesktopStyle(prefs, 'android', false)).toBe('ios');
  });
  it('defaults computers to Web while retaining explicit platform choices and mobile detection', () => {
    const defaults = parseDesktopPreferences(null);
    expect(resolveDesktopStyle(defaults, 'macos')).toBe('web');
    expect(resolveDesktopStyle(defaults, 'windows')).toBe('web');
    expect(resolveDesktopStyle(defaults, 'ios')).toBe('ios');
    for (const desktop of ['web', 'macos', 'windows', 'system'] as const) {
      expect(parseDesktopPreferences(JSON.stringify({ desktop })).desktop).toBe(desktop);
    }
    expect(createSystemAppearanceTheme('web').token?.borderRadius).toBe(8);
  });
  it('updates document, mounted consumers and persisted settings, and cleans up', () => {
    const view = render(<Probe />);
    fireEvent.click(screen.getByText('切换'));
    expect(screen.getByText('windows')).toBeTruthy();
    expect(document.documentElement.dataset.systemStyle).toBe('windows');
    expect(JSON.parse(localStorage.getItem(desktopPreferencesKey)!)).toEqual({
      desktop: 'windows',
      mobile: 'android'
    });
    act(() => {
      compact = true;
      viewportListener?.();
    });
    expect(screen.getByText('android')).toBeTruthy();
    expect(document.documentElement.dataset.systemStyle).toBe('android');
    act(() => {
      compact = false;
      viewportListener?.();
    });
    expect(screen.getByText('windows')).toBeTruthy();
    expect(document.documentElement.dataset.systemStyle).toBe('windows');
    view.unmount();
    expect(document.documentElement.dataset.systemStyle).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--system-card-radius')).toBe('');
    expect(removeListener).toHaveBeenCalled();
    render(<Probe />);
    expect(screen.getByText('windows')).toBeTruthy();
  });
  it('reacts to updates from another browser tab', () => {
    render(<Probe />);
    act(() => {
      localStorage.setItem(desktopPreferencesKey, '{"desktop":"macos"}');
      window.dispatchEvent(new StorageEvent('storage', { key: desktopPreferencesKey }));
    });
    expect(screen.getByText('macos')).toBeTruthy();
  });
  it('remains usable when storage is unavailable', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const ProbeValue = () => <output>{useDesktopStyle().style}</output>;
    const view = render(<ProbeValue />);
    act(() => setDesktopPreferences({ desktop: 'windows' }));
    expect(screen.getByText('windows')).toBeTruthy();
    view.unmount();
    set.mockRestore();
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: desktopPreferencesKey })));
  });
  it('preserves collaboration deep links and navigation context', () => {
    expect(isDesktopHome({ pathname: '/', search: '', state: null })).toBe(true);
    expect(isDesktopHome({ pathname: '/', search: '', state: { newConversation: true } })).toBe(
      true
    );
    expect(
      isDesktopHome({
        pathname: '/',
        search: '',
        state: { newConversation: true, mentionAgent: { id: 'a1' } }
      })
    ).toBe(false);
    for (const search of ['?cid=c1', '?purpose=automation', '?prompt=hello', '?id=a1'])
      expect(isDesktopHome({ pathname: '/', search })).toBe(false);
    expect(
      isDesktopHome({ pathname: '/', search: '', state: { mentionAgent: { id: 'a1' } } })
    ).toBe(false);
    expect(isDesktopHome({ pathname: '/agent', search: '' })).toBe(false);
  });
  it('recognizes the relocated desktop home at /desktop only in its bare form', () => {
    expect(isDesktopHome({ pathname: '/desktop', search: '', state: null })).toBe(true);
    expect(isDesktopHome({ pathname: '/desktop', search: '?section=files' })).toBe(false);
    expect(isDesktopHome({ pathname: '/desktop', search: '', state: { restore: true } })).toBe(
      false
    );
    // Bare / is the only legacy path still treated as the desktop home; the
    // router redirects it to the assistant before the workspace renders.
    expect(isDesktopHome({ pathname: '/files', search: '' })).toBe(false);
  });
  it('shares geometry across controls while preserving semantic colors', () => {
    const result = mergeSystemComponents(
      { Button: { colorPrimary: '#123456', borderRadius: 3 } },
      'ios'
    );
    expect(result?.Button).toMatchObject({
      colorPrimary: '#123456',
      borderRadius: 12,
      controlHeight: 44
    });
    expect(result?.Modal?.borderRadiusLG).toBe(24);
    expect(createSystemAppearanceTheme('windows').token?.borderRadius).toBe(4);
  });
});
