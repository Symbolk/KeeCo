import { describe, expect, it } from 'vitest';

import {
  MobileSendFailure,
  createMobileConnectivityProbe,
  createMobileHttpPendingWriter,
  createMobilePendingQueue,
  type MobilePendingWrite,
  type MobilePendingWriteStore
} from '../apps/mobile/src/index.js';

/**
 * M1 pending-queue transport (A05 host side, design E/07).
 *
 * `pending-queue.ts` owns order, identity and bounds; this file pins the
 * adapters that turn HTTP outcomes into the queue's two failure kinds, and the
 * connectivity belief the queue reads at drain time. The assertions encode the
 * classification table in `pending-transport.ts`, including the cases that are
 * easy to get wrong in a way that loses a user's write:
 *
 * - 401 is transient (a re-login can save the SAME entry) while 403 is
 *   terminal (a revoked credential cannot);
 * - a redirect is terminal — following it would send the body and its
 *   idempotency key to an origin the host never configured;
 * - an unknown target or a malformed route is terminal, never an endless retry;
 * - no authorization is captured at construction, so a rotated credential is
 *   used on the very next send;
 * - the probe starts OFFLINE and only an observed response flips it.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

interface FetchCall {
  readonly url: string;
  readonly init: RequestInit;
}

type FetchHandler = (call: FetchCall) => Response | Promise<Response>;

function fakeFetch(handler: FetchHandler): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const implementation = async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = { url: String(input), init: init ?? {} };
    calls.push(call);
    return handler(call);
  };
  return { fetchImpl: implementation as unknown as typeof fetch, calls };
}

const entry = (overrides: Partial<MobilePendingWrite> = {}): MobilePendingWrite => ({
  id: 'write-1',
  key: 'idempotency-1',
  target: 'notes',
  body: '{"title":"a"}',
  createdAt: 1,
  attempts: 0,
  state: 'pending',
  quarantine: null,
  ...overrides
});

async function failureOf(run: () => Promise<void>): Promise<MobileSendFailure> {
  try {
    await run();
  } catch (error) {
    if (error instanceof MobileSendFailure) return error;
    throw error;
  }
  throw new Error('the send resolved; this case must fail');
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });

describe('transport: mobile pending-queue HTTP writer', () => {
  it('sends the stored body byte-for-byte with the queue-owned idempotency key', async () => {
    const { fetchImpl, calls } = fakeFetch(() => json({ ok: true }));
    let authorizationCalls = 0;
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/api/v1/mobile/writes' }),
      authorization: () => {
        authorizationCalls += 1;
        return { kind: 'ok', value: 'device-key-1' };
      },
      fetchImpl
    });

    await writer.send(entry());

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://cloud.example.test/api/v1/mobile/writes');
    expect(calls[0]?.init.method).toBe('POST');
    const headers = new Headers(calls[0]?.init.headers);
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('idempotency-key')).toBe('idempotency-1');
    expect(headers.get('authorization')).toBe('Bearer device-key-1');
    expect(calls[0]?.init.body).toBe('{"title":"a"}');
    expect(authorizationCalls).toBe(1);
  });

  it('asks for authorization before every send so rotation lands on the next call', async () => {
    const keys = ['device-key-1', 'device-key-2'];
    let index = 0;
    const { fetchImpl, calls } = fakeFetch(() => json({ ok: true }));
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
      authorization: () => ({ kind: 'ok', value: keys[index++] ?? 'device-key-3' }),
      fetchImpl
    });

    await writer.send(entry({ id: 'a', key: 'k-a' }));
    await writer.send(entry({ id: 'b', key: 'k-b' }));

    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe('Bearer device-key-1');
    expect(new Headers(calls[1]?.init.headers).get('authorization')).toBe('Bearer device-key-2');
  });

  it('keeps a host-supplied content-type but never lets it fork the idempotency key', async () => {
    const { fetchImpl, calls } = fakeFetch(() => json({ ok: true }));
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({
        url: 'https://cloud.example.test/w',
        headers: { 'content-type': 'application/merge-patch+json', 'idempotency-key': 'forged' }
      }),
      fetchImpl
    });

    await writer.send(entry());

    const headers = new Headers(calls[0]?.init.headers);
    expect(headers.get('content-type')).toBe('application/merge-patch+json');
    expect(headers.get('idempotency-key')).toBe('idempotency-1');
  });

  it('refuses an unknown target terminally instead of retrying forever', async () => {
    const { fetchImpl, calls } = fakeFetch(() => json({ ok: true }));
    const writer = createMobileHttpPendingWriter({ resolveTarget: () => null, fetchImpl });

    const failure = await failureOf(() => writer.send(entry()));

    expect(failure.kind).toBe('terminal');
    expect(failure.code).toBe('mobile_send_target_unresolved');
    expect(calls).toHaveLength(0);
  });

  it('refuses a malformed route terminally, including embedded credentials', async () => {
    const { fetchImpl, calls } = fakeFetch(() => json({ ok: true }));
    const relative = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: '/api/v1/writes' }),
      fetchImpl
    });
    const withUserinfo = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://user:pass@cloud.example.test/w' }),
      fetchImpl
    });

    expect((await failureOf(() => relative.send(entry()))).code).toBe('mobile_send_target_invalid');
    expect((await failureOf(() => withUserinfo.send(entry()))).code).toBe(
      'mobile_send_target_invalid'
    );
    expect(calls).toHaveLength(0);
  });

  it('treats 401 and 429 as transient but 403 and 409 as terminal', async () => {
    const statuses: Record<number, { kind: string; code: string }> = {
      401: { kind: 'transient', code: 'mobile_send_unauthorized' },
      403: { kind: 'terminal', code: 'mobile_send_forbidden' },
      409: { kind: 'terminal', code: 'mobile_send_conflict' },
      429: { kind: 'transient', code: 'mobile_send_rate_limited' },
      503: { kind: 'transient', code: 'mobile_send_server_error' },
      422: { kind: 'terminal', code: 'mobile_send_http_422' }
    };
    for (const [status, expected] of Object.entries(statuses)) {
      const { fetchImpl } = fakeFetch(() => new Response('', { status: Number(status) }));
      const writer = createMobileHttpPendingWriter({
        resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
        fetchImpl
      });
      const failure = await failureOf(() => writer.send(entry()));
      expect(failure.kind, `status ${status}`).toBe(expected.kind);
      expect(failure.code, `status ${status}`).toBe(expected.code);
    }
  });

  it('keeps the server error code verbatim when the refusal carries one', async () => {
    const { fetchImpl } = fakeFetch(() =>
      json({ error: { code: 'WRITE_VALIDATION_FAILED' } }, 422)
    );
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
      fetchImpl
    });

    const failure = await failureOf(() => writer.send(entry()));

    expect(failure.kind).toBe('terminal');
    expect(failure.code).toBe('WRITE_VALIDATION_FAILED');
  });

  it('refuses to follow a redirect and never sends the body to the new origin', async () => {
    const { fetchImpl, calls } = fakeFetch(
      () => new Response('', { status: 302, headers: { location: 'https://evil.example.test/w' } })
    );
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
      fetchImpl
    });

    const failure = await failureOf(() => writer.send(entry()));

    expect(failure.kind).toBe('terminal');
    expect(failure.code).toBe('mobile_send_redirect_refused');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://cloud.example.test/w');
    // The classification alone is not enough: the runtime must be told not to
    // follow, or 307/308 would replay the body and idempotency key elsewhere
    // before this code ever sees a response.
    expect(calls[0]?.init.redirect).toBe('manual');
  });

  it('treats a browser opaque redirect as the same terminal refusal', async () => {
    // `redirect: 'manual'` in a browser yields status 0 / type
    // 'opaqueredirect'. That must not degrade into `mobile_send_http_0`.
    const opaque = {
      type: 'opaqueredirect',
      status: 0,
      body: null,
      headers: new Headers()
    } as unknown as Response;
    const { fetchImpl, calls } = fakeFetch(() => opaque);
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
      fetchImpl
    });

    const failure = await failureOf(() => writer.send(entry()));

    expect(failure.kind).toBe('terminal');
    expect(failure.code).toBe('mobile_send_redirect_refused');
    expect(calls).toHaveLength(1);
  });

  it('reports an unreachable network as transient', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
      fetchImpl
    });

    const failure = await failureOf(() => writer.send(entry()));

    expect(failure.kind).toBe('transient');
    expect(failure.code).toBe('mobile_send_unreachable');
  });

  it('reports a timeout as transient without quarantining the write', async () => {
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      })) as unknown as typeof fetch;
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
      fetchImpl,
      timeoutMs: 5
    });

    const failure = await failureOf(() => writer.send(entry()));

    expect(failure.kind).toBe('transient');
    expect(failure.code).toBe('mobile_send_timeout');
  });

  it('fails an entry transiently when authorization is unavailable, without any wire', async () => {
    const { fetchImpl, calls } = fakeFetch(() => json({ ok: true }));
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
      authorization: () => ({ kind: 'unavailable', reason: 'credential locked' }),
      fetchImpl
    });

    const failure = await failureOf(() => writer.send(entry()));

    expect(failure.kind).toBe('transient');
    expect(failure.code).toBe('mobile_auth_unavailable');
    expect(calls).toHaveLength(0);
  });

  it('reads at most the configured error-body budget', async () => {
    const { fetchImpl } = fakeFetch(
      () =>
        new Response(`${'x'.repeat(50)}${JSON.stringify({ code: 'LATE_CODE' })}`, { status: 400 })
    );
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
      fetchImpl,
      maxErrorBodyBytes: 20
    });

    const failure = await failureOf(() => writer.send(entry()));

    // The code sits past the budget, so the bounded read never sees it.
    expect(failure.code).toBe('mobile_send_http_400');
  });
});

describe('transport: mobile connectivity probe', () => {
  it('starts offline and only reports online after an observed response', async () => {
    const { fetchImpl, calls } = fakeFetch(() => new Response('', { status: 401 }));
    let clock = 0;
    const probe = createMobileConnectivityProbe({
      url: 'https://cloud.example.test/api/v1/health',
      fetchImpl,
      now: () => ++clock
    });

    expect(probe.online()).toBe(false);
    expect(probe.lastCheckedAt()).toBeNull();
    // Any HTTP response proves reachability; the status is the writer's job.
    expect(await probe.refresh()).toBe(true);
    expect(probe.online()).toBe(true);
    expect(probe.lastCheckedAt()).toBe(1);
    // The probe stays on the configured origin too.
    expect(calls[0]?.init.redirect).toBe('manual');
  });

  it('flips back offline when the probe cannot reach the server', async () => {
    let reachable = true;
    const fetchImpl = (async () => {
      if (!reachable) throw new TypeError('fetch failed');
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;
    const probe = createMobileConnectivityProbe({
      url: 'https://cloud.example.test/api/v1/health',
      fetchImpl
    });

    expect(await probe.refresh()).toBe(true);
    reachable = false;
    expect(await probe.refresh()).toBe(false);
    expect(probe.online()).toBe(false);
  });

  it('shares one in-flight probe between concurrent refreshes', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;
    const probe = createMobileConnectivityProbe({
      url: 'https://cloud.example.test/api/v1/health',
      fetchImpl
    });

    const [first, second] = await Promise.all([probe.refresh(), probe.refresh()]);

    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(calls).toBe(1);
  });

  it('refuses a non-http probe URL at construction', () => {
    expect(() => createMobileConnectivityProbe({ url: 'ws://cloud.example.test/health' })).toThrow(
      /http/u
    );
  });
});

describe('transport: writer + probe wired into the queue engine', () => {
  class MemoryStore implements MobilePendingWriteStore {
    readonly entries: MobilePendingWrite[] = [];
    async list(): Promise<readonly MobilePendingWrite[]> {
      return this.entries.map((candidate) => ({ ...candidate }));
    }
    async append(candidate: MobilePendingWrite): Promise<void> {
      this.entries.push({ ...candidate });
    }
    async update(candidate: MobilePendingWrite): Promise<void> {
      const index = this.entries.findIndex((held) => held.id === candidate.id);
      if (index < 0) throw new Error(`missing ${candidate.id}`);
      this.entries[index] = { ...candidate };
    }
    async remove(id: string): Promise<void> {
      const index = this.entries.findIndex((held) => held.id === id);
      if (index >= 0) this.entries.splice(index, 1);
    }
  }

  it('does not drain while the probe says offline, then drains the same entry', async () => {
    let reachable = false;
    const fetchImpl = (async () => {
      if (!reachable) throw new TypeError('fetch failed');
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;
    const probe = createMobileConnectivityProbe({
      url: 'https://cloud.example.test/api/v1/health',
      fetchImpl
    });
    const writer = createMobileHttpPendingWriter({
      resolveTarget: () => ({ url: 'https://cloud.example.test/w' }),
      fetchImpl
    });
    const store = new MemoryStore();
    const queue = createMobilePendingQueue({
      store,
      writer,
      online: probe.online,
      now: () => 1
    });
    expect(
      (
        await queue.enqueue({
          id: 'write-1',
          key: 'idempotency-1',
          target: 'notes',
          body: '{"title":"a"}'
        })
      ).ok
    ).toBe(true);

    expect(await queue.drain()).toMatchObject({ state: 'offline', pending: 1 });

    reachable = true;
    await probe.refresh();
    expect(await queue.drain()).toMatchObject({ state: 'drained', sent: 1 });
    expect(await queue.list()).toEqual([]);
  });
});
