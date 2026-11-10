import { Resolver } from 'node:dns/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DNSAddressResolver, SafeWebTransport } from '@keeco/websearch';

afterEach(() => vi.restoreAllMocks());
describe('deployment web DNS', () => {
  it('uses dedicated resolvers without changing process DNS and still rejects private results', async () => {
    const servers = vi.spyOn(Resolver.prototype, 'setServers').mockImplementation(() => {});
    vi.spyOn(Resolver.prototype, 'resolve4').mockResolvedValue(['198.18.1.68']);
    vi.spyOn(Resolver.prototype, 'resolve6').mockResolvedValue([]);
    const transport = new SafeWebTransport({ resolver: new DNSAddressResolver(['223.5.5.5']) });
    try {
      await expect(
        transport.request({
          tenantId: 't',
          url: 'https://example.com/',
          policy: async () => ({ internalWhitelist: [], internetBlacklist: [] }),
          signal: new AbortController().signal,
          purpose: 'fetch',
          limit: 1000,
          allowTruncation: false
        })
      ).rejects.toThrow('ssrf_blocked');
      expect(servers).toHaveBeenCalledWith(['223.5.5.5']);
    } finally {
      await transport.close();
    }
  });
  it('preserves system DNS when no deployment override is configured', async () => {
    const servers = vi.spyOn(Resolver.prototype, 'setServers');
    vi.spyOn(Resolver.prototype, 'resolve4').mockResolvedValue(['93.184.216.34']);
    vi.spyOn(Resolver.prototype, 'resolve6').mockResolvedValue([]);
    await expect(
      new DNSAddressResolver().resolve('example.com', new AbortController().signal)
    ).resolves.toEqual(['93.184.216.34']);
    expect(servers).not.toHaveBeenCalled();
  });
});
