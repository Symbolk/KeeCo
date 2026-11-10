import { describe, expect, it } from 'vitest';
import { allowHttpDevelopmentSessionCookies, resolveApiProxyTarget } from './apiProxyTarget';

describe('development API proxy contract', () => {
  it('resolves HTTP(S) targets and rejects non-HTTP or relative targets', () => {
    expect(resolveApiProxyTarget()).toBe('http://localhost:8080');
    expect(resolveApiProxyTarget(' https://api.example.com/ ')).toBe('https://api.example.com');
    for (const target of ['/api', 'file:///tmp/api', 'ws://localhost', 'invalid']) {
      expect(() => resolveApiProxyTarget(target)).toThrow('absolute HTTP(S)');
    }
  });

  it('keeps session protections while adapting Secure for the HTTP development origin', () => {
    const response = {
      headers: {
        'set-cookie': [
          'session=value; Secure; HttpOnly; SameSite=Lax; Path=/',
          'other=value; secure'
        ],
        'cache-control': 'public'
      }
    };
    allowHttpDevelopmentSessionCookies({
      on(event, listener) {
        expect(event).toBe('proxyRes');
        listener(response);
      }
    });
    expect(response.headers['set-cookie']).toEqual([
      'session=value; HttpOnly; SameSite=Lax; Path=/',
      'other=value'
    ]);
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
