import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('local browser WebSocket authorization', () => {
  it.each(['http://127.0.0.1:9900', 'http://[::1]:9900', 'http://localhost:9900'])(
    'loads the grant at %s and only sends it to the same listener API',
    async (origin) => {
      const location = new URL(origin);
      const caches = { open: vi.fn(async () => ({ match: async () => new Response('proof') })) };
      vi.stubGlobal('window', { location, caches });
      vi.stubGlobal('caches', caches);
      vi.stubGlobal('BroadcastChannel', undefined);
      const { loadLocalBrowserGrant, localBrowserSocketProtocols } =
        await import('./localBrowserSocket');
      await loadLocalBrowserGrant();
      const socket = new URL('/api/v1/interactions/view', origin);
      socket.protocol = 'ws:';
      expect(localBrowserSocketProtocols(socket.href, 'keeco.test')).toEqual([
        'keeco.test',
        'keeco-browser-proof.proof'
      ]);
      socket.port = '9910';
      expect(localBrowserSocketProtocols(socket.href, 'keeco.test')).toBe('keeco.test');
      expect(localBrowserSocketProtocols('wss://example.com/api/view', 'keeco.test')).toBe(
        'keeco.test'
      );
      expect(localBrowserSocketProtocols('/assets/view', 'keeco.test')).toBe('keeco.test');
    }
  );

  it('does not load local grants on a hosted Web origin', async () => {
    const caches = { open: vi.fn() };
    vi.stubGlobal('window', { location: new URL('https://example.com'), caches });
    vi.stubGlobal('caches', caches);
    const { loadLocalBrowserGrant } = await import('./localBrowserSocket');
    await loadLocalBrowserGrant();
    expect(caches.open).not.toHaveBeenCalled();
  });
});
