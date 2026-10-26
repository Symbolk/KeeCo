import { EventEmitter } from 'node:events';
import multicastDns from 'multicast-dns';
import { createSocket, type Socket } from 'node:dgram';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { openComposition, personalLocalProfile } from '@keeco/plugins';
import type { HostNetworkAddress } from '@keeco/contracts';
import {
  DeviceDiscoveryRecords,
  DeviceDiscoveryService,
  DeviceDiscoveryError,
  createMdnsDeviceDiscoveryDriver,
  createDeviceDiscoveryPlugin,
  createHostNetworkPlugin,
  createNodeHostNetwork,
  type DeviceDiscoveryDriver
} from '@keeco/connections';

const selected: HostNetworkAddress = {
  interfaceName: 'test-interface',
  address: '192.0.2.10',
  family: 'IPv4',
  cidr: '192.0.2.10/24',
  internal: false,
  discoveryAvailable: true
};
const serviceName = 'Peer._keeco._tcp.local';
type Response = multicastDns.ResponsePacket;
const response = (fields: Partial<Response> = {}): Response => ({
  type: 'response',
  id: 0,
  flags: 0,
  questions: [],
  answers: [],
  authorities: [],
  additionals: [],
  ...fields
});
const announcement = (version = '1', ttl = 120): Response => ({
  ...response(),
  type: 'response',
  answers: [{ name: '_keeco._tcp.local', type: 'PTR', class: 'IN', ttl, data: serviceName }],
  additionals: [
    {
      name: serviceName,
      type: 'SRV',
      class: 'IN',
      ttl,
      data: { port: 4311, target: 'peer.local', weight: 0, priority: 0 }
    },
    {
      name: serviceName,
      type: 'TXT',
      class: 'IN',
      ttl,
      data: [Buffer.from(`v=${version}`), Buffer.from('accountId=must-not-project')]
    },
    { name: 'peer.local', type: 'A', class: 'IN', ttl, data: '192.0.2.20' }
  ]
});
const network = { addresses: () => [selected] };
const empty = { candidates: [], completedAt: new Date(0).toISOString() };
afterEach(() => vi.useRealTimers());

describe('LAN discovery records (untrusted DNS-SD)', () => {
  it('joins split records, exposes only bounded discovery fields, never claims identity', () => {
    const records = new DeviceDiscoveryRecords(selected);
    const full = announcement();
    records.accept(response({ answers: full.answers }), '192.0.2.20', 1000);
    expect(records.candidates(1000)).toEqual([]);
    records.accept(response({ additionals: full.additionals }), '192.0.2.20', 1000);
    expect(records.candidates(1000)).toEqual([
      {
        serviceName: serviceName.toLowerCase(),
        interfaceName: selected.interfaceName,
        localAddress: selected.address,
        address: '192.0.2.20',
        port: 4311,
        discoveryVersion: '1',
        supportedDiscoveryVersion: true,
        verified: false,
        expiresAt: new Date(121000).toISOString()
      }
    ]);
  });
  it('does not mix records from different advertisers', () => {
    const records = new DeviceDiscoveryRecords(selected);
    const full = announcement();
    records.accept(response({ answers: full.answers }), '192.0.2.20', 0);
    records.accept(response({ additionals: full.additionals }), '192.0.2.21', 0);
    expect(records.candidates(0)).toEqual([]);
  });
  it.each(['198.51.100.1', '127.0.0.1', '224.0.0.251', '::1', selected.address])(
    'ignores off-link, multicast and self source %s',
    (source) => {
      const records = new DeviceDiscoveryRecords(selected);
      expect(records.accept(announcement(), source, 0)).toEqual([]);
      expect(records.candidates(0)).toEqual([]);
    }
  );
  it('does not follow an advertised third-party address or hostname', () => {
    const records = new DeviceDiscoveryRecords(selected);
    const packet = announcement();
    packet.additionals = packet.additionals?.map((item) =>
      item.type === 'A' ? { ...item, data: '169.254.169.254' } : item
    );
    records.accept(packet, '192.0.2.20', 0);
    expect(records.candidates(0)).toEqual([]);
  });
  it('expires records and applies goodbye TTL=0', () => {
    const records = new DeviceDiscoveryRecords(selected);
    records.accept(announcement('1', 1), '192.0.2.20', 0);
    expect(records.candidates(999)).toHaveLength(1);
    expect(records.candidates(1000)).toEqual([]);
    records.accept(announcement(), '192.0.2.20', 1000);
    records.accept(announcement('1', 0), '192.0.2.20', 1001);
    expect(records.candidates(1001)).toEqual([]);
  });
  it('retains an unsupported version as explicitly unsupported, rejects missing or ambiguous versions', () => {
    const records = new DeviceDiscoveryRecords(selected);
    records.accept(announcement('2'), '192.0.2.20', 0);
    expect(records.candidates(0)[0]?.supportedDiscoveryVersion).toBe(false);
    const packet = announcement();
    packet.additionals = packet.additionals?.map((item) =>
      item.type === 'TXT' ? { ...item, data: [Buffer.from('v=1'), Buffer.from('V=2')] } : item
    );
    records.accept(packet, '192.0.2.20', 1);
    expect(records.candidates(1)).toEqual([]);
  });
  it('bounds total packets even when records are irrelevant', () => {
    const records = new DeviceDiscoveryRecords(selected);
    for (let i = 0; i < 4096; i++) records.accept(response(), '192.0.2.20', 0);
    expect(() => records.accept(response(), '192.0.2.20', 0)).toThrow('discovery_limit_exceeded');
  });
  it('bounds retained records and queried names', () => {
    const records = new DeviceDiscoveryRecords(selected);
    expect(() => {
      for (let i = 0; i < 300; i++)
        records.accept(
          {
            ...response(),
            type: 'response',
            answers: [
              {
                name: '_keeco._tcp.local',
                type: 'PTR',
                class: 'IN',
                ttl: 120,
                data: `p${i}._keeco._tcp.local`
              }
            ]
          },
          '192.0.2.20',
          0
        );
    }).toThrow('discovery_limit_exceeded');
  });
});

function pendingDriver() {
  const scan = vi.fn<DeviceDiscoveryDriver['scan']>(
    (_selected, signal) =>
      new Promise((_resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      })
  );
  return { scan };
}

describe('host-selected discovery lifecycle', () => {
  it('rejects unknown or loopback interfaces and extra authority fields before opening sockets', async () => {
    const driver = { scan: vi.fn(async () => empty) };
    const service = new DeviceDiscoveryService(network, driver);
    await expect(
      service.scan({ interfaceName: 'unknown', address: selected.address })
    ).rejects.toThrow('discovery_interface_unavailable');
    await expect(
      service.scan({
        interfaceName: selected.interfaceName,
        address: selected.address,
        accountId: 'forged'
      } as never)
    ).rejects.toThrow('discovery_invalid_request');
    const internal = new DeviceDiscoveryService(
      { addresses: () => [{ ...selected, internal: true }] },
      driver
    );
    await expect(
      internal.scan({ interfaceName: selected.interfaceName, address: selected.address })
    ).rejects.toThrow('discovery_interface_unavailable');
    expect(driver.scan).not.toHaveBeenCalled();
  });
  it('allows one scan, cancels it on shutdown, and rejects cached handles after shutdown', async () => {
    const driver = pendingDriver();
    const service = new DeviceDiscoveryService(network, driver);
    const running = service.scan({
      interfaceName: selected.interfaceName,
      address: selected.address
    });
    const rejected = expect(running).rejects.toThrow('discovery_closed');
    await expect(
      service.scan({ interfaceName: selected.interfaceName, address: selected.address })
    ).rejects.toThrow('discovery_busy');
    await service.close();
    await rejected;
    await expect(
      service.scan({ interfaceName: selected.interfaceName, address: selected.address })
    ).rejects.toThrow('discovery_closed');
  });
  it('aborts when the selected network disappears, including during a scan', async () => {
    vi.useFakeTimers();
    let addresses = [selected];
    const service = new DeviceDiscoveryService({ addresses: () => addresses }, pendingDriver());
    const running = service.scan({
      interfaceName: selected.interfaceName,
      address: selected.address
    });
    const rejected = expect(running).rejects.toThrow('discovery_interface_unavailable');
    await Promise.resolve();
    addresses = [];
    await vi.advanceTimersByTimeAsync(250);
    await rejected;
    await service.close();
  });
  it('cancels on caller disconnect and permits the next request', async () => {
    const driver = pendingDriver();
    const service = new DeviceDiscoveryService(network, driver);
    const controller = new AbortController();
    const running = service.scan(
      { interfaceName: selected.interfaceName, address: selected.address },
      controller.signal
    );
    const rejected = expect(running).rejects.toThrow('discovery_cancelled');
    controller.abort();
    await rejected;
    driver.scan.mockResolvedValueOnce(empty);
    await expect(
      service.scan({ interfaceName: selected.interfaceName, address: selected.address })
    ).resolves.toEqual(empty);
    await service.close();
  });
  it('mounts through Cordis, starts no scan at mount, and closes on provider unload', async () => {
    const ctx = new Context();
    const composition = openComposition(ctx, personalLocalProfile);
    const driver = pendingDriver();
    try {
      await composition.mount({
        name: '@keeco/plugins/builtin/connections/host-network',
        plugin: createHostNetworkPlugin(network)
      });
      const fiber = await composition.mount({
        name: '@keeco/plugins/builtin/connections/device-discovery',
        plugin: createDeviceDiscoveryPlugin(driver)
      });
      expect(driver.scan).not.toHaveBeenCalled();
      const cached = ctx.deviceDiscovery;
      const running = cached.scan({
        interfaceName: selected.interfaceName,
        address: selected.address
      });
      const rejected = expect(running).rejects.toThrow('discovery_closed');
      await fiber.dispose();
      await rejected;
      expect(() => cached.addresses()).toThrow('discovery_closed');
    } finally {
      await composition.dispose();
      await ctx.fiber.dispose();
    }
  });
  it('projects real host interfaces without MAC addresses or entity IDs', () => {
    for (const address of createNodeHostNetwork().addresses()) {
      expect(address).not.toHaveProperty('mac');
      expect(address).not.toHaveProperty('deviceId');
      if (address.internal || address.family !== 'IPv4')
        expect(address.discoveryAvailable).toBe(false);
    }
  });
});

function fakeMdns() {
  const events = new EventEmitter();
  const socket = Object.assign(events, {
    query: vi.fn((_query, callback) => callback(null)),
    destroy: vi.fn((callback) => callback())
  });
  const factory = vi.fn(() => socket as unknown as multicastDns.MulticastDNS);
  return { socket, factory };
}
describe('mDNS adapter boundaries (socket substitute)', () => {
  it('selects exactly one interface, issues DNS queries only, and closes before returning', async () => {
    vi.useFakeTimers();
    const { socket, factory } = fakeMdns();
    const driver = createMdnsDeviceDiscoveryDriver(factory);
    const running = driver.scan(selected, new AbortController().signal);
    socket.emit('ready');
    socket.emit('response', announcement(), { address: '192.0.2.20', port: 5353 });
    expect(factory).toHaveBeenCalledWith({
      interface: selected.address,
      bind: '0.0.0.0',
      type: 'udp4',
      loopback: false
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect((await running).candidates).toHaveLength(1);
    expect(socket.destroy).toHaveBeenCalledTimes(1);
    expect(socket.query.mock.calls[0]?.[0]).toEqual({
      questions: [{ name: '_keeco._tcp.local', type: 'PTR' }]
    });
  });
  it.each(['error', 'warning'])(
    'reports %s instead of successful empty results and releases resources',
    async (event) => {
      const { socket, factory } = fakeMdns();
      const driver = createMdnsDeviceDiscoveryDriver(factory);
      const running = driver.scan(selected, new AbortController().signal);
      const rejected = expect(running).rejects.toThrow('discovery_network_failed');
      socket.emit(event, new Error('test interface permission denial'));
      await rejected;
      expect(socket.destroy).toHaveBeenCalledTimes(1);
    }
  );
  it('does not create a socket when cancelled before admission', async () => {
    const { factory } = fakeMdns();
    const controller = new AbortController();
    controller.abort(new DeviceDiscoveryError('discovery_cancelled'));
    await expect(
      createMdnsDeviceDiscoveryDriver(factory).scan(selected, controller.signal)
    ).rejects.toThrow('discovery_cancelled');
    expect(factory).not.toHaveBeenCalled();
  });
  it('cleans up a real-library membership failure after socket setup finishes', async () => {
    vi.useFakeTimers();
    const events = new EventEmitter();
    let closed = false;
    const socket = Object.assign(events, {
      bind: (_port: number, _address: string, callback: () => void) => {
        queueMicrotask(() => {
          events.emit('listening');
          callback();
        });
      },
      addMembership: () => {
        throw new Error('membership denied');
      },
      setMulticastTTL: vi.fn(() => {
        if (closed) throw new Error('socket closed during setup');
      }),
      setMulticastLoopback: vi.fn(),
      close: vi.fn((callback: () => void) => {
        closed = true;
        callback();
      })
    });
    const driver = createMdnsDeviceDiscoveryDriver((options) =>
      multicastDns({
        ...options,
        socket: socket as unknown as Socket
      })
    );
    await expect(driver.scan(selected, new AbortController().signal)).rejects.toThrow(
      'discovery_network_failed'
    );
    expect(socket.setMulticastTTL).toHaveBeenCalledTimes(1);
    expect(socket.close).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('sends a real DNS-SD query over isolated loopback UDP and closes on cancellation', async () => {
  const receiverSocket = createSocket('udp4');
  const senderSocket = createSocket('udp4');
  const bind = (socket: ReturnType<typeof createSocket>) =>
    new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(0, '127.0.0.1', () => {
        socket.removeListener('error', reject);
        resolve();
      });
    });
  let receiver: multicastDns.MulticastDNS | undefined;
  let senderClosed = false;
  senderSocket.once('close', () => {
    senderClosed = true;
  });
  const controller = new AbortController();
  let queryTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await bind(receiverSocket);
    await bind(senderSocket);
    const port = receiverSocket.address().port;
    receiver = multicastDns({ socket: receiverSocket, multicast: false, bind: false, port });
    const seen = new Promise<multicastDns.QueryPacket>((resolve, reject) => {
      queryTimeout = setTimeout(() => reject(new Error('isolated DNS query timed out')), 2000);
      receiver!.once('query', resolve);
      receiver!.once('error', reject);
    });
    // Explicit transport fixture: real codec + UDP, no multicast or real LAN discovery.
    const driver = createMdnsDeviceDiscoveryDriver((options) =>
      multicastDns({
        ...options,
        socket: senderSocket,
        multicast: false,
        bind: false,
        ip: '127.0.0.1',
        port
      })
    );
    const running = driver.scan(selected, controller.signal);
    const rejected = expect(running).rejects.toThrow('discovery_cancelled');
    const packet = await seen;
    expect(packet.questions).toEqual([{ name: '_keeco._tcp.local', type: 'PTR', class: 'IN' }]);
    controller.abort(new DeviceDiscoveryError('discovery_cancelled'));
    await rejected;
    expect(senderClosed).toBe(true);
  } finally {
    clearTimeout(queryTimeout);
    controller.abort(new DeviceDiscoveryError('discovery_cancelled'));
    if (receiver) await new Promise<void>((resolve) => receiver!.destroy(resolve));
    else receiverSocket.close();
    if (!senderClosed) senderSocket.close();
  }
});
