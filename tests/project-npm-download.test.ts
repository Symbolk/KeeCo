import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  SafeWebTransport,
  WebSearchError,
  type NetworkRequest,
  type NetworkResponse
} from '@keeco/websearch';
import {
  createNpmDependencyRuntime,
  publicNpmArchiveUrl
} from '../packages/execution-plane/src/project-npm-download.js';

const body = Buffer.from('verified archive');
const integrity = `sha512-${createHash('sha512').update(body).digest('base64')}`;
const url = 'https://registry.npmjs.org/example/-/example-1.0.0.tgz';
const plan = {
  root: '',
  packageDigest: 'a'.repeat(64),
  lockDigest: 'b'.repeat(64),
  digest: 'c'.repeat(64),
  packages: [{ url, integrity }]
};
const args = () => ({
  tenantId: 'isolated',
  plan,
  signal: new AbortController().signal,
  validate: vi.fn(async () => {})
});
const result = (): NetworkResponse => ({
  statusCode: 200,
  contentType: 'application/octet-stream',
  body,
  finalUrl: url,
  truncated: false,
  revalidate: vi.fn(async () => {})
});

describe('controlled npm archive download', () => {
  it.each([
    'http://registry.npmjs.org/example/-/example.tgz',
    'https://registry.npmjs.org.evil.example/example/-/example.tgz',
    'https://user:secret@registry.npmjs.org/example/-/example.tgz',
    'https://registry.npmjs.org/example/-/example.tgz?token=private',
    'https://registry.npmjs.org/example/-/example.tgz#fragment',
    'https://registry.npmjs.org/a/../example/-/example.tgz',
    'https://registry.npmjs.org/%65xample/-/example.tgz',
    'https://registry.npmjs.org:444/example/-/example.tgz',
    'https://127.0.0.1/example/-/example.tgz',
    'file:///etc/passwd'
  ])('rejects unapproved URL %s before any request', async (value) => {
    const request = vi.fn(async () => result());
    const runtime = createNpmDependencyRuntime({ request, close: async () => {} });
    await expect(
      runtime.download({
        ...args(),
        plan: { ...plan, packages: [plan.packages[0]!, { url: value, integrity }] }
      })
    ).rejects.toThrow('registry_unsupported');
    expect(request).not.toHaveBeenCalled();
  });
  it('accepts canonical scoped archives and delegates actual address checks without credentials or redirects', async () => {
    expect(
      publicNpmArchiveUrl('https://registry.npmjs.org/@scope/name/-/name-1.2.3.tgz')
    ).toContain('@scope/name');
    const response = result();
    const request = vi.fn(async (input: NetworkRequest) => {
      expect(input).toMatchObject({
        url,
        redirects: false,
        allowTruncation: false,
        purpose: 'fetch'
      });
      expect(input).not.toHaveProperty('headers');
      expect(await input.policy()).toEqual({ internetBlacklist: [], internalWhitelist: [] });
      expect(() => input.authorizeUrl?.('https://other.example/a.tgz')).toThrow();
      return response;
    });
    const input = args();
    const runtime = createNpmDependencyRuntime({ request, close: async () => {} });
    expect(await runtime.download(input)).toEqual([{ bytes: body, integrity }]);
    expect(input.validate).toHaveBeenCalledTimes(2);
    expect(response.revalidate).toHaveBeenCalledOnce();
  });
  it('stops on corrupt, truncated, redirected or failed responses', async () => {
    for (const override of [
      { body: Buffer.from('corrupt') },
      { truncated: true },
      { statusCode: 302 },
      { finalUrl: 'https://other.example/archive.tgz' }
    ]) {
      const request = vi.fn(async () => ({ ...result(), ...override }));
      const runtime = createNpmDependencyRuntime({ request, close: async () => {} });
      await expect(
        runtime.download({
          ...args(),
          plan: { ...plan, packages: [...plan.packages, ...plan.packages] }
        })
      ).rejects.toThrow();
      expect(request).toHaveBeenCalledTimes(1);
    }
  });
  it('rechecks authorization when retrying a transient connection or registry failure', async () => {
    const request = vi
      .fn(async () => result())
      .mockRejectedValueOnce(new WebSearchError('upstream_error', 'proxy_connection_failed'))
      .mockResolvedValueOnce({ ...result(), statusCode: 503 });
    const input = args();
    const runtime = createNpmDependencyRuntime({ request, close: async () => {} });
    expect(await runtime.download(input)).toEqual([{ bytes: body, integrity }]);
    expect(input.validate).toHaveBeenCalledTimes(3);
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('uses the existing transport to reject private DNS answers before a socket is opened', async () => {
    const transport = new SafeWebTransport({
      proxyMode: 'direct',
      resolver: { resolve: async () => ['127.0.0.1'] }
    });
    const runtime = createNpmDependencyRuntime(transport);
    try {
      await expect(runtime.download(args())).rejects.toThrow();
    } finally {
      await runtime.close();
    }
  });
  it('checks authorization before requests and again before retaining their results', async () => {
    const request = vi.fn(async () => result());
    const runtime = createNpmDependencyRuntime({ request, close: async () => {} });
    await expect(
      runtime.download({
        ...args(),
        validate: async () => {
          throw Error('revoked');
        }
      })
    ).rejects.toThrow('revoked');
    expect(request).not.toHaveBeenCalled();
    const response = result();
    response.revalidate = async () => {
      throw Error('revoked after download');
    };
    request.mockResolvedValue(response);
    await expect(runtime.download(args())).rejects.toThrow('revoked after download');
  });
});
