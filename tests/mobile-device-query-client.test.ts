// Deterministic transport tests, not a model or real Android service.
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { DeviceQueryClient } from '../apps/mobile/host/device-query-client.js';
import type { TrustedDeviceExecutionFacility } from '../apps/mobile/src/trusted-device-execution.js';

function fixture() {
  const native = readFileSync(
    new URL(
      '../apps/mobile/android/app/src/main/java/ac/cn/tlaic/keeco/trusted/shizuku/KeecoShizukuClient.kt',
      import.meta.url
    ),
    'utf8'
  );
  const capabilities = JSON.parse(native.match(/JSONObject\("""(\{.*?\})"""\)/)![1]!);
  let epoch = 'first',
    sequence = 0,
    sink = (_raw: string) => {};
  const requests: { handle: number; incarnation: string }[] = [];
  const facility: TrustedDeviceExecutionFacility = {
    describe: () =>
      JSON.stringify({
        abi: 1,
        backend: 'shizuku-shell',
        incarnation: epoch,
        readQueries: true,
        capabilities
      }),
    subscribe: (fn) => {
      sink = fn;
      return () => {
        sink = () => {};
      };
    },
    cancel: vi.fn(),
    submit: (raw) => {
      const handle = ++sequence;
      requests.push({ handle, ...JSON.parse(raw) });
      return handle;
    }
  };
  const client = new DeviceQueryClient(facility);
  const reply = (value: unknown, at = 0) =>
    sink(
      JSON.stringify({
        kind: 'result',
        ...requests[at],
        value,
        operation: undefined,
        timeoutMs: undefined,
        query: undefined
      })
    );
  return {
    client,
    requests,
    reply,
    facility,
    restart: () => {
      epoch = 'second';
    }
  };
}
const result = { kind: 'system-info', sdk: 36, release: '16', securityPatch: '2026-10-01' };
const tick = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

it('rechecks authority after preparation and publication without dispatching denied calls', async () => {
  const f = fixture();
  await expect(
    f.client.query(
      { kind: 'system-info' },
      async () => {
        throw new Error('denied');
      },
      new AbortController().signal
    )
  ).rejects.toThrow('denied');
  expect(f.requests).toHaveLength(0);
  let checks = 0;
  const pending = f.client.query(
    { kind: 'system-info' },
    async () => {
      if (++checks > 1) throw new Error('revoked');
    },
    new AbortController().signal
  );
  await tick();
  f.reply(result);
  await expect(pending).rejects.toThrow('revoked');
  expect(f.facility.cancel).toHaveBeenCalledWith(1);
});

it('rejects package scope substitution and stale service results', async () => {
  const f = fixture();
  const pending = f.client.query(
    { kind: 'package-info', packages: ['org.allowed.app'] },
    async () => {},
    new AbortController().signal
  );
  await tick();
  f.reply({ kind: 'package-info', packages: [{ packageName: 'org.other.app', found: false }] });
  await expect(pending).rejects.toThrow('scope_mismatch');
  const stale = f.client.query(
    { kind: 'system-info' },
    async () => {},
    new AbortController().signal
  );
  await tick();
  f.restart();
  f.reply(result, 1);
  await expect(stale).rejects.toThrow('stale');
});

it('bounds pending work and cancels without treating cancellation as a device receipt', async () => {
  const f = fixture();
  const signal = new AbortController();
  const pending = Array.from({ length: 8 }, () =>
    f.client.query({ kind: 'system-info' }, async () => {}, signal.signal)
  );
  const outcomes = Promise.allSettled(pending);
  await tick();
  await expect(
    f.client.query({ kind: 'system-info' }, async () => {}, signal.signal)
  ).rejects.toThrow('busy');
  signal.abort();
  expect((await outcomes).every((outcome) => outcome.status === 'rejected')).toBe(true);
  expect(f.requests).toHaveLength(8);
});

it('expires a silent Binder request locally while physical cancellation remains unproven', async () => {
  vi.useFakeTimers();
  const f = fixture();
  try {
    const pending = f.client.query(
      { kind: 'system-info' },
      async () => {},
      new AbortController().signal
    );
    const outcome = expect(pending).rejects.toThrow('timeout');
    await tick();
    await vi.advanceTimersByTimeAsync(5000);
    await outcome;
    expect(f.facility.cancel).toHaveBeenCalledWith(1);
  } finally {
    f.client.cancel();
    vi.useRealTimers();
  }
});
