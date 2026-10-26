import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { encodeBase64Text } from '@keeco/contracts/base64';
import { sha256BytesHex } from '@keeco/contracts/sha256';
import {
  MOBILE_RESULT_CHUNK_BYTES,
  MOBILE_RESULT_MAX_BYTES,
  receiveMobileTransferredResult
} from '../packages/contracts/src/mobile-transfer.js';

function transfer(value: unknown = { notes: '会议纪要汉字🙂'.repeat(20000) }) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const descriptor = {
    kind: 'keeco.result-transfer',
    version: 1,
    transferId: newEntityId(),
    sourceCallId: 'native-source-1',
    sourceEntry: 'session.items',
    byteLength: bytes.length,
    sha256: sha256BytesHex(bytes),
    chunkBytes: MOBILE_RESULT_CHUNK_BYTES,
    expiresAt: Date.now() + 60000
  };
  const release = vi.fn(async () => null);
  const read = vi.fn(async ({ offset }: { offset: number }) => {
    const nextOffset = Math.min(bytes.length, offset + MOBILE_RESULT_CHUNK_BYTES);
    return {
      transferId: descriptor.transferId,
      sourceCallId: descriptor.sourceCallId,
      offset,
      data: encodeBase64Text(bytes.subarray(offset, nextOffset)),
      nextOffset,
      done: nextOffset === bytes.length
    };
  });
  return { bytes, descriptor, read, release };
}

it('reassembles multi-packet Unicode exactly and releases without rerunning the source operation', async () => {
  const value = { notes: '会议纪要汉字🙂'.repeat(20000) };
  const fixture = transfer(value);
  expect(fixture.bytes.length).toBeGreaterThan(256 * 1024);
  expect(
    await receiveMobileTransferredResult(fixture.descriptor, {
      expectedEntry: 'session.items',
      ...fixture
    })
  ).toEqual(value);
  expect(fixture.read.mock.calls.map(([arg]) => arg.offset)).toEqual(
    Array.from(
      { length: Math.ceil(fixture.bytes.length / MOBILE_RESULT_CHUNK_BYTES) },
      (_, n) => n * MOBILE_RESULT_CHUNK_BYTES
    )
  );
  expect(fixture.release).toHaveBeenCalledOnce();
});

it.each(['entry', 'call', 'transfer', 'offset', 'length', 'done', 'digest', 'base64'] as const)(
  'rejects %s tampering and releases the transfer without returning partial data',
  async (kind) => {
    const fixture = transfer();
    if (kind === 'entry') fixture.descriptor.sourceEntry = 'session.events';
    if (kind === 'digest') fixture.descriptor.sha256 = '0'.repeat(64);
    const original = fixture.read.getMockImplementation()!;
    fixture.read.mockImplementation(async (input) => {
      const chunk = await original(input);
      if (kind === 'call') chunk.sourceCallId = 'other-call';
      if (kind === 'transfer') chunk.transferId = newEntityId();
      if (kind === 'offset') chunk.offset += 1;
      if (kind === 'length') chunk.nextOffset += 1;
      if (kind === 'done') chunk.done = !chunk.done;
      if (kind === 'base64') chunk.data = '!'.repeat(chunk.data.length);
      return chunk;
    });
    await expect(
      receiveMobileTransferredResult(fixture.descriptor, {
        expectedEntry: 'session.items',
        ...fixture
      })
    ).rejects.toThrow();
    expect(fixture.release).toHaveBeenCalledOnce();
  }
);

it('refuses oversized descriptors before allocating or pulling a chunk', async () => {
  const fixture = transfer();
  fixture.descriptor.byteLength = MOBILE_RESULT_MAX_BYTES + 1;
  await expect(
    receiveMobileTransferredResult(fixture.descriptor, {
      expectedEntry: 'session.items',
      ...fixture
    })
  ).rejects.toThrow();
  expect(fixture.read).not.toHaveBeenCalled();
});

it('cancels after a pending chunk and releases without consuming any later chunk', async () => {
  const fixture = transfer();
  const abort = new AbortController();
  const original = fixture.read.getMockImplementation()!;
  fixture.read.mockImplementation(async (input) => {
    const chunk = await original(input);
    abort.abort();
    return chunk;
  });
  await expect(
    receiveMobileTransferredResult(fixture.descriptor, {
      expectedEntry: 'session.items',
      ...fixture,
      signal: abort.signal
    })
  ).rejects.toThrow();
  expect(fixture.read).toHaveBeenCalledOnce();
  expect(fixture.release).toHaveBeenCalledOnce();
});

it('rejects excessive JSON depth even when bytes and digest match', async () => {
  let value: unknown = null;
  for (let n = 0; n < 20; n += 1) value = { nested: value };
  const fixture = transfer(value);
  await expect(
    receiveMobileTransferredResult(fixture.descriptor, {
      expectedEntry: 'session.items',
      ...fixture
    })
  ).rejects.toThrow();
  expect(fixture.release).toHaveBeenCalledOnce();
});

it('preserves own JSON property names without changing object prototypes', async () => {
  const value: unknown = JSON.parse('{"__proto__":{"polluted":true}}');
  const fixture = transfer(value);
  expect(
    await receiveMobileTransferredResult(fixture.descriptor, {
      expectedEntry: 'session.items',
      ...fixture
    })
  ).toEqual(value);
  expect(Object.prototype).not.toHaveProperty('polluted');
});

import { createTrustedResultTransfers } from '../apps/mobile/host/trusted-result-transfers.js';
import {
  mobileResultTransferSchema,
  MOBILE_RESULT_TTL_MS
} from '../packages/contracts/src/mobile-transfer.js';

function ownerFixture() {
  let account = 'first';
  let revision = 1;
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const owner = createTrustedResultTransfers({
    authorize: async (entry) => {
      if (entry !== 'session.items') return null;
      const admittedAccount = account;
      const admittedRevision = revision;
      return async () => {
        if (account !== admittedAccount || revision !== admittedRevision)
          throw new Error('access_revoked');
      };
    },
    schedule: (callback) => {
      const id = ++timerId;
      timers.set(id, callback);
      return id;
    },
    clearTimer: (timer) => {
      if (typeof timer === 'number') timers.delete(timer);
    }
  });
  const prepare = async (callId = 'source-call') => {
    await owner.transport.begin('session.items', {}, callId);
    return mobileResultTransferSchema.parse(
      await owner.transport.prepare(callId, { text: '会'.repeat(100000) })
    );
  };
  const read = (descriptor: ReturnType<typeof mobileResultTransferSchema.parse>, offset = 0) =>
    owner.entries.get('result.read')!({
      transferId: descriptor.transferId,
      sourceCallId: descriptor.sourceCallId,
      offset
    });
  return {
    owner,
    prepare,
    read,
    timers,
    setAccount: (value: string) => {
      account = value;
    },
    changeRevision: () => {
      revision++;
    }
  };
}

it.each(['account', 'permission'] as const)(
  'destroys unread cached bytes after %s changes',
  async (reason) => {
    const fixture = ownerFixture();
    try {
      const descriptor = await fixture.prepare();
      await fixture.read(descriptor);
      if (reason === 'account') fixture.setAccount('second');
      else fixture.changeRevision();
      await expect(fixture.read(descriptor, MOBILE_RESULT_CHUNK_BYTES)).rejects.toThrow(
        'access_revoked'
      );
      expect(fixture.owner.usage()).toEqual({ active: 0, bytes: 0, pending: 0 });
      expect(fixture.timers.size).toBe(0);
      await expect(fixture.read(descriptor)).rejects.toThrow('result_transfer_missing');
    } finally {
      fixture.owner.dispose();
    }
  }
);

it('never shares a transfer between engine generations even with the same account and source call', async () => {
  const first = ownerFixture();
  const second = ownerFixture();
  try {
    const descriptor = await first.prepare();
    await expect(second.read(descriptor)).rejects.toThrow('result_transfer_missing');
    expect(first.owner.usage().active).toBe(1);
    first.owner.transport.releaseCall(descriptor.sourceCallId);
    await expect(first.read(descriptor)).rejects.toThrow('result_transfer_missing');
    expect(first.owner.usage()).toEqual({ active: 0, bytes: 0, pending: 0 });
  } finally {
    first.owner.dispose();
    second.owner.dispose();
  }
});

it('expires abandoned buffers by timer without requiring another request', async () => {
  const fixture = ownerFixture();
  try {
    const descriptor = await fixture.prepare();
    expect(descriptor.expiresAt - Date.now()).toBeLessThanOrEqual(MOBILE_RESULT_TTL_MS);
    for (const fire of [...fixture.timers.values()]) fire();
    expect(fixture.owner.usage()).toEqual({ active: 0, bytes: 0, pending: 0 });
    await expect(fixture.read(descriptor)).rejects.toThrow('result_transfer_missing');
  } finally {
    fixture.owner.dispose();
  }
});

it('bounds active transfers and recovers capacity after releasing one', async () => {
  const fixture = ownerFixture();
  try {
    const first = await fixture.prepare('first');
    await fixture.prepare('second');
    let thirdFinished = false;
    const third = fixture.prepare('third').then((value) => {
      thirdFinished = true;
      return value;
    });
    void third.catch(() => undefined);
    await Promise.resolve();
    expect(thirdFinished).toBe(false);
    expect(fixture.owner.readConcurrency()).toEqual({ executing: 0, waiting: 1 });
    expect(fixture.owner.usage().active).toBe(2);
    fixture.owner.transport.releaseCall(first.sourceCallId);
    await third;
    expect(thirdFinished).toBe(true);
    expect(fixture.owner.usage().active).toBe(2);
    expect(fixture.owner.readConcurrency()).toEqual({ executing: 0, waiting: 0 });
  } finally {
    fixture.owner.dispose();
  }
  expect(fixture.timers.size).toBe(0);
  expect(fixture.owner.usage()).toEqual({ active: 0, bytes: 0, pending: 0 });
});

it('never creates a transfer for an unregistered mutation result', async () => {
  const fixture = ownerFixture();
  try {
    await fixture.owner.transport.begin('session.create', {}, 'mutation-call');
    await expect(
      fixture.owner.transport.prepare('mutation-call', { text: '会'.repeat(100000) })
    ).rejects.toThrow('result_transfer_not_authorized');
    expect(fixture.owner.usage()).toEqual({ active: 0, bytes: 0, pending: 0 });
  } finally {
    fixture.owner.dispose();
  }
});

it.each(['dispose', 'expire'] as const)(
  'does not return a chunk after %s while its authority check is pending',
  async (action) => {
    let checking = false;
    let releaseCheck: () => void = () => {};
    let entered: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      releaseCheck = resolve;
    });
    let expire: () => void = () => {};
    const owner = createTrustedResultTransfers({
      schedule: (callback) => {
        expire = callback;
        return 1;
      },
      clearTimer: () => {},
      authorize: async () => async () => {
        if (checking) {
          entered();
          await blocked;
        }
      }
    });
    try {
      await owner.transport.begin('session.items', {}, 'source');
      const descriptor = mobileResultTransferSchema.parse(
        await owner.transport.prepare('source', { text: '会'.repeat(100000) })
      );
      checking = true;
      const pending = owner.entries.get('result.read')!({
        transferId: descriptor.transferId,
        sourceCallId: descriptor.sourceCallId,
        offset: 0
      });
      await started;
      if (action === 'dispose') owner.dispose();
      else expire();
      releaseCheck();
      await expect(pending).rejects.toThrow('result_transfer_expired');
      expect(owner.usage()).toEqual({ active: 0, bytes: 0, pending: 0 });
    } finally {
      releaseCheck();
      owner.dispose();
    }
  }
);

import {
  createMobileNativeBridge,
  MOBILE_NATIVE_BRIDGE_PROTOCOL_MAJOR,
  MOBILE_NATIVE_BRIDGE_PROTOCOL_MINOR,
  type MobileNativeRequestEnvelope
} from '../packages/contracts/src/mobile-native-bridge.js';

it('uses one end-to-end deadline across the initial response and all chunks', async () => {
  vi.useFakeTimers();
  const fixture = transfer();
  const requests: MobileNativeRequestEnvelope[] = [];
  const cancel = vi.fn();
  let key = 0;
  const bridge = createMobileNativeBridge({
    newKey: () => `nb-${(++key).toString(16).padStart(32, '0')}`,
    carrier: {
      cancel,
      request: async (envelope) => {
        requests.push(envelope);
        const response = async (result: unknown, delay: number) => {
          await new Promise((resolve) => setTimeout(resolve, delay));
          return {
            kind: 'result',
            key: envelope.key,
            protocol: {
              major: MOBILE_NATIVE_BRIDGE_PROTOCOL_MAJOR,
              minor: MOBILE_NATIVE_BRIDGE_PROTOCOL_MINOR
            },
            result
          };
        };
        if (envelope.operation === 'session.items') return response(fixture.descriptor, 40);
        if (envelope.operation === 'result.read') {
          const payload = envelope.payload as { offset: number };
          return response(await fixture.read(payload), 45);
        }
        return {
          kind: 'result',
          key: envelope.key,
          protocol: {
            major: MOBILE_NATIVE_BRIDGE_PROTOCOL_MAJOR,
            minor: MOBILE_NATIVE_BRIDGE_PROTOCOL_MINOR
          },
          result: { released: true }
        };
      }
    }
  });
  try {
    let outcome: unknown;
    const pending = bridge
      .request('session.items', { sessionId: newEntityId() }, { timeoutMs: 100 })
      .then(
        (value) => {
          outcome = value;
        },
        (error) => {
          outcome = error;
        }
      );
    await vi.advanceTimersByTimeAsync(101);
    expect(outcome).toMatchObject({ code: 'mobile_bridge_deadline_exceeded' });
    await pending;
    expect(requests.filter((request) => request.operation === 'session.items')).toHaveLength(1);
    expect(cancel).toHaveBeenCalled();
    // Native carrier cancellation can suppress only the UI waiter; it is not a
    // promise that the trusted cache was released. Send explicit cleanup too.
    expect(requests.filter((request) => request.operation === 'result.release')).toHaveLength(1);
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});

it('does not interpret a business object from an unregistered operation as a transfer', async () => {
  const fixture = transfer();
  fixture.descriptor.sourceEntry = 'memory.document.save';
  const result = await receiveMobileTransferredResult(fixture.descriptor, {
    expectedEntry: 'memory.document.save',
    ...fixture
  });
  expect(result).toBe(fixture.descriptor);
  expect(fixture.read).not.toHaveBeenCalled();
  expect(fixture.release).not.toHaveBeenCalled();
});

it('releases a descriptor that arrives after the original request timed out without a cancel channel', async () => {
  vi.useFakeTimers();
  const fixture = transfer();
  const requests: MobileNativeRequestEnvelope[] = [];
  let key = 0;
  const bridge = createMobileNativeBridge({
    newKey: () => `nb-${(++key).toString(16).padStart(32, '0')}`,
    carrier: {
      request: async (envelope) => {
        requests.push(envelope);
        if (envelope.operation === 'session.items')
          await new Promise((resolve) => setTimeout(resolve, 40));
        return {
          kind: 'result',
          key: envelope.key,
          protocol: {
            major: MOBILE_NATIVE_BRIDGE_PROTOCOL_MAJOR,
            minor: MOBILE_NATIVE_BRIDGE_PROTOCOL_MINOR
          },
          result: envelope.operation === 'session.items' ? fixture.descriptor : { released: true }
        };
      }
    }
  });
  try {
    const outcome = bridge
      .request('session.items', { sessionId: newEntityId() }, { timeoutMs: 10 })
      .catch((error) => error);
    await vi.advanceTimersByTimeAsync(11);
    expect(await outcome).toMatchObject({ code: 'mobile_bridge_deadline_exceeded' });
    await vi.advanceTimersByTimeAsync(40);
    expect(requests.filter((request) => request.operation === 'session.items')).toHaveLength(1);
    expect(requests.filter((request) => request.operation === 'result.read')).toHaveLength(0);
    expect(requests.filter((request) => request.operation === 'result.release')).toHaveLength(1);
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});
