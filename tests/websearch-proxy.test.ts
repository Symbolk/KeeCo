import { createServer } from 'node:http';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SafeWebTransport } from '@keeco/websearch';

const cleanup: (() => Promise<void>)[] = [];
beforeEach(() => {
  for (const key of ['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']) {
    vi.stubEnv(key, '');
    vi.stubEnv(key.toUpperCase(), '');
  }
});
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.unstubAllEnvs();
});

async function fixture(status = 200) {
  const seen: string[] = [];
  const proxy = createServer((req, res) => {
    seen.push(req.url!);
    res.writeHead(status, { 'content-type': 'text/plain' });
    res.end('proxy content');
  });
  proxy.on('connect', (req, socket) => {
    seen.push(`CONNECT ${req.url}`);
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n');
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  cleanup.push(
    () =>
      new Promise<void>((resolve) => {
        proxy.closeAllConnections();
        proxy.close(() => resolve());
      })
  );
  const address = proxy.address() as { port: number };
  const resolve = vi.fn(async () => ['198.18.1.1']);
  const transport = new SafeWebTransport({
    proxyUrl: `http://127.0.0.1:${address.port}`,
    resolver: { resolve }
  });
  cleanup.push(() => transport.close());
  return { transport, seen, resolve, proxyUrl: `http://127.0.0.1:${address.port}`, proxy };
}
const request = (url: string) => ({
  tenantId: 'tenant',
  url,
  signal: AbortSignal.timeout(3000),
  purpose: 'fetch' as const,
  policy: async () => ({ internalWhitelist: [], internetBlacklist: [] }),
  limit: 100,
  allowTruncation: true
});

it('lets the configured proxy resolve public hostnames instead of rejecting local fake DNS', async () => {
  const { transport, seen, resolve } = await fixture();
  const response = await transport.request(request('http://public.example/page'));
  expect(response.body.toString()).toBe('proxy content');
  expect(seen).toEqual(['http://public.example/page']);
  expect(resolve).not.toHaveBeenCalled();
  await response.revalidate();
});

it('applies a trusted system route to actual requests and keeps private targets out of the proxy', async () => {
  const { proxyUrl, seen, resolve } = await fixture();
  const systemProxy = vi.fn(async () => proxyUrl);
  const transport = new SafeWebTransport({ systemProxy, resolver: { resolve } });
  cleanup.push(() => transport.close());
  expect((await transport.request(request('http://public.example/system'))).body.toString()).toBe(
    'proxy content'
  );
  await expect(transport.request(request('http://127.0.0.1/'))).rejects.toMatchObject({
    reason: 'ssrf_blocked'
  });
  expect(systemProxy).toHaveBeenCalledTimes(1);
  expect(seen).toEqual(['http://public.example/system']);
  expect(resolve).not.toHaveBeenCalled();
});

it('consumes the complete proxy response before closing its one-use connection', async () => {
  const { transport, proxy } = await fixture();
  proxy.removeAllListeners('request');
  proxy.on('request', (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.write('first chunk;');
    setTimeout(() => {
      if (req.headers.connection === 'close') res.destroy();
      else res.end('last chunk');
    }, 10);
  });
  const response = await transport.request(request('http://public.example/stream'));
  expect(response.body.toString()).toBe('first chunk;last chunk');
  expect(response.truncated).toBe(false);
});

it('keeps private literals, metadata and public deny rules blocked before the proxy', async () => {
  const { transport, seen } = await fixture();
  for (const url of ['http://127.0.0.1/', 'http://169.254.169.254/', 'http://198.18.1.5/'])
    await expect(transport.request(request(url))).rejects.toMatchObject({ code: 'policy_denied' });
  await expect(
    transport.request({
      ...request('http://denied.example/'),
      policy: async () => ({ internalWhitelist: [], internetBlacklist: ['denied.example'] })
    })
  ).rejects.toMatchObject({ reason: 'acl_denied' });
  expect(seen).toEqual([]);
});

it('reports proxy authentication refusal distinctly', async () => {
  const { transport } = await fixture(407);
  await expect(transport.request(request('http://public.example/'))).rejects.toMatchObject({
    reason: 'proxy_denied'
  });
});

it('uses HTTPS CONNECT and reports tunnel refusal without a DNS/direct retry', async () => {
  const { transport, seen, resolve } = await fixture();
  await expect(transport.request(request('https://public.example/'))).rejects.toMatchObject({
    reason: 'proxy_denied'
  });
  expect(seen).toEqual(['CONNECT public.example:443']);
  expect(resolve).not.toHaveBeenCalled();
});

it('uses the execution process environment when no proxy URL is configured', async () => {
  const { proxyUrl, seen, resolve } = await fixture();
  vi.stubEnv('HTTP_PROXY', proxyUrl);
  const transport = new SafeWebTransport({ resolver: { resolve } });
  cleanup.push(() => transport.close());
  await expect(transport.request(request('http://public.example/env'))).resolves.toMatchObject({
    statusCode: 200
  });
  expect(seen).toEqual(['http://public.example/env']);
  expect(resolve).not.toHaveBeenCalled();
});

it.each(['direct', 'config-bypass'] as const)(
  'routes %s through validated direct DNS and retains internal ACL checks',
  async (mode) => {
    const { proxyUrl, seen } = await fixture();
    const resolve = vi.fn(async () => ['127.0.0.1']);
    vi.stubEnv('HTTP_PROXY', 'http://unreachable.example:3128');
    const transport = new SafeWebTransport({
      ...(mode === 'direct' ? { proxyMode: 'direct' as const } : { proxyUrl }),
      ...(mode === 'config-bypass' ? { noProxy: 'fixture.example' } : {}),
      resolver: { resolve },
      exceptions: { allow: async () => true }
    });
    cleanup.push(() => transport.close());
    const input = request(`http://fixture.example:${new URL(proxyUrl).port}/direct`);
    await expect(transport.request(input)).rejects.toMatchObject({ reason: 'ssrf_blocked' });
    expect(seen).toEqual([]);
    const response = await transport.request({
      ...input,
      policy: async () => ({ internalWhitelist: ['fixture.example'], internetBlacklist: [] })
    });
    expect(response.statusCode).toBe(200);
    expect(seen).toEqual(['/direct']);
    expect(resolve).toHaveBeenCalled();
  }
);

it('routes through the explicit proxy even when ambient no_proxy matches (config is authoritative)', async () => {
  const { proxyUrl, seen, resolve } = await fixture();
  vi.stubEnv('NO_PROXY', 'fixture.example');
  const transport = new SafeWebTransport({
    proxyUrl,
    resolver: { resolve },
    exceptions: { allow: async () => true }
  });
  cleanup.push(() => transport.close());
  const input = request(`http://fixture.example:${new URL(proxyUrl).port}/direct`);
  const response = await transport.request({
    ...input,
    policy: async () => ({ internalWhitelist: ['fixture.example'], internetBlacklist: [] })
  });
  expect(response.statusCode).toBe(200);
  // Served BY the configured proxy (absolute-form request URL) — ambient
  // no_proxy is not a bypass channel over deployment configuration, and the
  // proxy owns DNS resolution.
  expect(seen).toEqual([`http://fixture.example:${new URL(proxyUrl).port}/direct`]);
  expect(resolve).not.toHaveBeenCalled();
});

it('does not retry a broken proxy through direct DNS', async () => {
  const { proxyUrl, proxy, resolve } = await fixture();
  await new Promise<void>((done) => proxy.close(() => done()));
  const transport = new SafeWebTransport({ proxyMode: 'proxy', proxyUrl, resolver: { resolve } });
  cleanup.push(() => transport.close());
  await expect(transport.request(request('http://public.example/'))).rejects.toMatchObject({
    reason: 'proxy_connection_failed'
  });
  expect(resolve).not.toHaveBeenCalled();
});

it('re-evaluates bypass and private-address policy on every redirect', async () => {
  const proxied = await fixture();
  const direct = await fixture();
  const destination = `http://fixture.example:${new URL(direct.proxyUrl).port}/redirected`;
  proxied.proxy.removeAllListeners('request');
  proxied.proxy.on('request', (_req, res) => {
    res.writeHead(302, { location: destination });
    res.end();
  });
  const resolve = vi.fn(async () => ['127.0.0.1']);
  const transport = new SafeWebTransport({
    proxyUrl: proxied.proxyUrl,
    noProxy: 'fixture.example',
    resolver: { resolve },
    exceptions: { allow: async () => true }
  });
  cleanup.push(() => transport.close());
  const input = { ...request('http://public.example/'), redirects: true };
  await expect(transport.request(input)).rejects.toMatchObject({ reason: 'ssrf_blocked' });
  expect(direct.seen).toEqual([]);
  const response = await transport.request({
    ...input,
    policy: async () => ({ internalWhitelist: ['fixture.example'], internetBlacklist: [] })
  });
  expect(response.finalUrl).toBe(destination);
  expect(direct.seen).toEqual(['/redirected']);
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(resolve).toHaveBeenCalledWith('fixture.example', expect.any(AbortSignal));
});
