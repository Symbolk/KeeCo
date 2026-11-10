import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createSystemProxyResolver } from '../apps/desktop/src/system-proxy.js';
import { HostControlServer } from '../apps/desktop/src/host-control.js';
import { HostKeyProvider, SocketHostControlTransport } from '../apps/api/src/host-key-provider.js';

describe('desktop system network routes', () => {
  it.each([
    ['DIRECT', null],
    ['PROXY 127.0.0.1:1082; DIRECT', 'http://127.0.0.1:1082'],
    ['HTTPS proxy.example:8443; PROXY fallback.example:80', 'https://proxy.example:8443'],
    ['PROXY [::1]:3128', 'http://[::1]:3128'],
    ['DIRECT; PROXY proxy.example:3128', null]
  ])('preserves the first OS route %s', async (route, proxyUrl) => {
    const resolve = vi.fn(async () => route!);
    expect(
      await createSystemProxyResolver(resolve)(
        'https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz'
      )
    ).toEqual({ proxyUrl });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it.each([
    '',
    'SOCKS5 127.0.0.1:1080; DIRECT',
    'PROXY user:secret@proxy.example:3128',
    'PROXY proxy.example:0',
    'PROXY proxy.example:65536',
    'PROXY proxy.example:3128/path'
  ])('refuses unsupported or malformed routes without choosing a fallback: %s', async (route) => {
    await expect(
      createSystemProxyResolver(async () => route)('https://registry.npmjs.org/')
    ).rejects.toThrow();
  });

  it('rejects credentials and non-network schemes before invoking OS resolution', async () => {
    const resolve = vi.fn(async () => 'DIRECT');
    for (const url of [
      'file:///etc/passwd',
      'https://user:secret@example.com/',
      'https://example.com/#secret'
    ])
      await expect(createSystemProxyResolver(resolve)(url)).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
  });

  it('negotiates the authenticated host channel and reads changed routes without persisting them', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-system-proxy-'));
    const socketPath = join(directory, 'host.sock');
    const handshakePath = join(directory, 'nonce');
    let route = 'PROXY 127.0.0.1:1082';
    const resolve = vi.fn(async () => route);
    const server = await HostControlServer.start({
      socketPath,
      noncePath: handshakePath,
      platform: process.platform,
      log: () => {},
      files: { resolve: () => null },
      vault: {
        status: async () => ({ state: 'unavailable', backend: 'test', keyCount: 0, reason: null }),
        list: async () => [],
        get: async () => {
          throw Error('unused');
        },
        put: async () => {},
        remove: async () => {}
      },
      hostInfo: {
        appVersion: 'test',
        platform: process.platform,
        arch: process.arch,
        packaged: false,
        protocol: 1
      },
      resolveSystemProxy: createSystemProxyResolver(resolve)
    });
    const transport = new SocketHostControlTransport({ socketPath, handshakePath });
    const provider = new HostKeyProvider({ transport });
    try {
      expect(await provider.resolveSystemProxy('https://registry.npmjs.org/')).toEqual({
        proxyUrl: 'http://127.0.0.1:1082'
      });
      route = 'DIRECT';
      expect(await provider.resolveSystemProxy('https://registry.npmjs.org/')).toEqual({
        proxyUrl: null
      });
      route = 'SOCKS5 127.0.0.1:1080';
      await expect(
        provider.resolveSystemProxy('https://registry.npmjs.org/')
      ).rejects.toMatchObject({ code: 'system_proxy_failed' });
      expect(resolve).toHaveBeenCalledTimes(3);
    } finally {
      await provider.close();
      await server.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('does not reinterpret an older host or malformed reply as DIRECT', async () => {
    const request = vi.fn(async () => ({}));
    const provider = new HostKeyProvider({ transport: { request, close: async () => {} } });
    await expect(provider.resolveSystemProxy('https://registry.npmjs.org/')).rejects.toMatchObject({
      code: 'system_proxy_unavailable'
    });
    request.mockImplementation(async (op?: string) =>
      op === 'host.info' ? { systemProxy: true } : { proxyUrl: 'http://user:secret@localhost:3128' }
    );
    await expect(provider.resolveSystemProxy('https://registry.npmjs.org/')).rejects.toThrow();
  });
});
