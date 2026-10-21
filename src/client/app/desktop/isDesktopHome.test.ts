import { describe, expect, it } from 'vitest';
import { isDesktopHome } from './isDesktopHome';

describe('desktop home routing', () => {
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
});
