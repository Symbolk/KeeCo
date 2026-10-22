import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleMobileNativeApiRequest,
  hasMobileNativeCarrier,
  resetMobileNativeTransportForTest
} from './mobileNativeTransport';

/**
 * Phase 5a account-vertical verification (client half). The transport is the
 * shared UI's ONLY path to the native trusted host; these assertions pin:
 *
 *  - web default unchanged: without a carrier every /api path returns null
 *    (the fetch path stays byte-for-byte the previous behavior), and carrier
 *    ABSENCE is never cached — a carrier that disappears mid-session yields
 *    null (fetch fallback) and one that (re)appears is picked up immediately;
 *  - activation is capability-derived: a carrier that does not report
 *    verified_mobile_runtime answers typed 503 unavailability, never a fake
 *    success and never a localhost fetch — and once it reports ready, the
 *    same carrier serves mapped paths without a restart;
 *  - the three mapped paths answer from the trusted account view with the
 *    REAL owner-user projection (roles come from the view verbatim — no
 *    role synthesis), and a null current-account is an honest 401;
 *  - every other /api path answers the typed mobile_native_unavailable 503;
 *  - a carrier answering a foreign correlation key, a foreign protocol
 *    major, garbage, or nothing at all before the deadline is a TYPED
 *    transport failure (never not-ready, never a raw exception).
 *
 * Fixtures emit REAL protocol v1.1 envelopes (the contracts validator inside
 * the shared client parses them exactly as the native host would produce
 * them); no production capability check is weakened to make them pass.
 */

interface CarrierCall {
  operation: string;
  payload: Record<string, unknown> | null;
}

/** A truthful READY capability report of the current Android build. */
const READY_CAPABILITIES: Record<string, boolean> = {
  verified_mobile_runtime: true,
  local_sqlite: true,
  os_secure_storage: true,
  local_execution: false,
  private_files: false,
  offline_pending_queue: false
};

function installCarrier(
  handler: (call: CarrierCall, key: string) => unknown
): { calls: CarrierCall[] } {
  const calls: CarrierCall[] = [];
  const carrier = {
    request: (envelope: { key: string; operation: string; payload: Record<string, unknown> | null }) =>
      new Promise((resolve) => {
        calls.push({ operation: envelope.operation, payload: envelope.payload });
        resolve(handler({ operation: envelope.operation, payload: envelope.payload }, envelope.key));
      })
  };
  vi.stubGlobal('__keecoNativeBridge', carrier);
  return { calls };
}

const describeResult = (key: string, capabilities: Record<string, boolean> = READY_CAPABILITIES) => ({
  kind: 'result',
  protocol: { major: 1, minor: 1 },
  key,
  result: { protocol: { major: 1, minor: 1 }, capabilities, platformLabel: 'android' }
});

const accountView = {
  accountId: '0192abba-0000-7000-8000-000000000001',
  displayName: 'default',
  email: 'default.0192abba-0000-7000-8000-000000000001@accounts.invalid',
  ownerUser: {
    userId: '0192abba-0000-7000-8000-000000000002',
    tenantId: '0192abba-0000-7000-8000-000000000003',
    email: 'default.0192abba-0000-7000-8000-000000000001@accounts.invalid',
    displayName: 'default',
    status: 'active',
    roles: ['tenant_admin']
  }
};

const resultEnvelope = (key: string, result: unknown) => ({
  kind: 'result',
  protocol: { major: 1, minor: 1 },
  key,
  result
});

beforeEach(() => {
  resetMobileNativeTransportForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetMobileNativeTransportForTest();
});

async function errorBody(response: Response | null): Promise<{ error: { code: string } }> {
  expect(response).not.toBeNull();
  return (await response?.json()) as { error: { code: string } };
}

describe('mobile native transport activation', () => {
  it('returns null for every /api path when no carrier exists (web default)', async () => {
    expect(await handleMobileNativeApiRequest('GET', '/api/center/v1/me')).toBeNull();
    expect(await handleMobileNativeApiRequest('POST', '/api/v1/auth/local-default')).toBeNull();
    expect(hasMobileNativeCarrier()).toBe(false);
  });

  it('answers typed 503 unavailability while the host is not verified yet', async () => {
    installCarrier((call, key) =>
      describeResult(key, { verified_mobile_runtime: false, local_sqlite: true })
    );
    const response = await handleMobileNativeApiRequest('GET', '/api/public/v1/auth-mode');
    expect(response?.status).toBe(503);
    expect((await errorBody(response)).error.code).toBe('mobile_native_unavailable');
  });

  it('passes non-/api paths through untouched', async () => {
    installCarrier((call, key) => describeResult(key));
    expect(await handleMobileNativeApiRequest('GET', '/assets/app.js')).toBeNull();
  });

  it('re-reads the carrier every call: absence is never cached, reappearance is honored', async () => {
    installCarrier((call, key) =>
      call.operation === 'account.current'
        ? resultEnvelope(key, accountView)
        : describeResult(key)
    );
    // 1. carrier present: mapped answer
    const withCarrier = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(withCarrier?.status).toBe(200);
    // 2. carrier disappears: the ORIGINAL fetch path resumes immediately
    //    (null — never a cached verdict, never a typed 503 against a browser)
    vi.unstubAllGlobals();
    expect(hasMobileNativeCarrier()).toBe(false);
    expect(await handleMobileNativeApiRequest('GET', '/api/center/v1/me')).toBeNull();
    // 3. carrier reappears (next launch generation): picked up on the very
    //    next call with a fresh handshake, no restart needed
    installCarrier((call, key) =>
      call.operation === 'account.current'
        ? resultEnvelope(key, accountView)
        : describeResult(key)
    );
    const again = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(again?.status).toBe(200);
  });

  it('a not-ready host converges to ready without a page restart', async () => {
    let ready = false;
    installCarrier((call, key) =>
      call.operation === 'host.describe'
        ? describeResult(key, ready ? READY_CAPABILITIES : { local_sqlite: true })
        : resultEnvelope(key, accountView)
    );
    const first = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(first?.status).toBe(503);
    expect((await errorBody(first)).error.code).toBe('mobile_native_unavailable');
    // The not-ready verdict expires (REPROBE_INTERVAL_MS); fake timers move
    // both the clock and the transport's re-probe window forward.
    ready = true;
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(600);
    const second = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(second?.status).toBe(200);
  });

  it('a READY verdict never leaks to a different carrier object', async () => {
    // Carrier A earns READY and serves a mapped call…
    installCarrier((call, key) =>
      call.operation === 'account.current'
        ? resultEnvelope(key, accountView)
        : describeResult(key)
    );
    const onA = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(onA?.status).toBe(200);
    // …then B replaces it IMMEDIATELY (inside the 500 ms window) without the
    // verified capability. B must handshake itself: no inherited READY.
    installCarrier((call, key) =>
      call.operation === 'host.describe'
        ? describeResult(key, { verified_mobile_runtime: false, local_sqlite: true })
        : resultEnvelope(key, accountView)
    );
    const onB = await handleMobileNativeApiRequest('GET', '/api/public/v1/auth-mode');
    expect(onB?.status).toBe(503);
    expect((await errorBody(onB)).error.code).toBe('mobile_native_unavailable');
    // And a BROKEN replacement carrier is a transport failure, never a
    // silent 200 inherited from A.
    installCarrier((_call, key) => ({
      kind: 'result',
      protocol: { major: 2, minor: 0 },
      key,
      result: accountView
    }));
    const onBroken = await handleMobileNativeApiRequest('GET', '/api/public/v1/auth-mode');
    expect(onBroken?.status).toBe(503);
    expect((await errorBody(onBroken)).error.code).toBe('mobile_native_transport_failed');
  });
});

describe('mapped trusted-account paths', () => {
  it('auth-mode reports the real local-default posture', async () => {
    installCarrier((call, key) => describeResult(key));
    const response = await handleMobileNativeApiRequest('GET', '/api/public/v1/auth-mode');
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ mode: 'local-default' });
  });

  it('local-default drives trusted account.bootstrap and returns the account id', async () => {
    const { calls } = installCarrier((call, key) =>
      call.operation === 'account.bootstrap'
        ? resultEnvelope(key, accountView)
        : describeResult(key)
    );
    const response = await handleMobileNativeApiRequest('POST', '/api/v1/auth/local-default');
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ accountId: accountView.accountId });
    expect(calls.some((call) => call.operation === 'account.bootstrap')).toBe(true);
  });

  it('me derives the owner-user view verbatim (no role synthesis)', async () => {
    installCarrier((call, key) =>
      call.operation === 'account.current'
        ? resultEnvelope(key, accountView)
        : describeResult(key)
    );
    const response = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(response?.status).toBe(200);
    const me = (await response?.json()) as Record<string, unknown>;
    expect(me['accountId']).toBe(accountView.accountId);
    expect(me['id']).toBe(accountView.ownerUser?.userId);
    expect(me['tenantId']).toBe(accountView.ownerUser?.tenantId);
    expect(me['roles']).toEqual(['tenant_admin']);
    expect(me['productSurface']).toBe('application');
  });

  it('a null current account is an honest 401', async () => {
    installCarrier((call, key) =>
      call.operation === 'account.current'
        ? resultEnvelope(key, null)
        : describeResult(key)
    );
    const response = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(response?.status).toBe(401);
  });

  it('a view without the owner projection answers typed unavailability, not a guessed user', async () => {
    installCarrier((call, key) =>
      call.operation === 'account.current'
        ? resultEnvelope(key, { ...accountView, ownerUser: null })
        : describeResult(key)
    );
    const response = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(response?.status).toBe(503);
    expect((await errorBody(response)).error.code).toBe('mobile_native_unavailable');
  });
});

describe('unbacked paths and carrier misbehavior', () => {
  it('every unbacked /api path answers the typed mobile_native_unavailable 503', async () => {
    installCarrier((call, key) => describeResult(key));
    for (const [method, path] of [
      ['GET', '/api/self/v1/sessions'],
      ['POST', '/api/self/v1/sessions'],
      ['GET', '/api/self/v1/collaboration-run']
    ] as const) {
      const response = await handleMobileNativeApiRequest(method, path);
      expect(response?.status).toBe(503);
      expect((await errorBody(response)).error.code).toBe('mobile_native_unavailable');
    }
  });

  it('a carrier answering a foreign correlation key is a typed transport failure', async () => {
    installCarrier(() => ({
      kind: 'result',
      protocol: { major: 1, minor: 1 },
      key: 'nb-00000000deadbeef',
      result: accountView
    }));
    const response = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(response?.status).toBe(503);
    expect((await errorBody(response)).error.code).toBe('mobile_native_transport_failed');
  });

  it('a carrier speaking a foreign protocol major is a typed transport failure, not not-ready', async () => {
    installCarrier((_call, key) => ({
      kind: 'result',
      protocol: { major: 2, minor: 0 },
      key,
      result: accountView
    }));
    const response = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(response?.status).toBe(503);
    expect((await errorBody(response)).error.code).toBe('mobile_native_transport_failed');
  });

  it('a carrier that never answers fails typed at the deadline, never hangs', async () => {
    vi.useFakeTimers();
    const carrier = {
      request: () => new Promise<unknown>(() => undefined) // never settles
    };
    vi.stubGlobal('__keecoNativeBridge', carrier);
    const pending = handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    const response = await vi.advanceTimersByTimeAsync(20_000).then(() => pending);
    expect(response?.status).toBe(503);
    expect((await errorBody(response)).error.code).toBe('mobile_native_transport_failed');
  });

  it('a carrier refusing an operation surfaces its typed code, not a raw exception', async () => {
    installCarrier((_call, key) => ({
      kind: 'failure',
      protocol: { major: 1, minor: 1 },
      key,
      failure: { code: 'mobile_bridge_operation_unavailable' }
    }));
    const response = await handleMobileNativeApiRequest('GET', '/api/center/v1/me');
    expect(response?.status).toBe(503);
    expect((await errorBody(response)).error.code).toBe('mobile_native_unavailable');
  });

  it('an already-aborted caller rejects before touching the carrier', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      handleMobileNativeApiRequest('GET', '/api/center/v1/me', controller.signal)
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('aborting a pending handshake propagates as a caller abort, not a 503 verdict', async () => {
    vi.useFakeTimers();
    // The carrier answers NOTHING — neither the handshake nor the deadline
    // path decides the outcome; the caller's abort does.
    vi.stubGlobal('__keecoNativeBridge', {
      request: () => new Promise<unknown>(() => undefined)
    });
    const controller = new AbortController();
    const pending = handleMobileNativeApiRequest('GET', '/api/center/v1/me', controller.signal);
    // Attach the rejection assertion BEFORE the abort can fire, so the
    // rejection is always observed by this handler and never surfaces as an
    // unhandled rejection between the timer advance and the await below.
    const observed = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    setTimeout(() => controller.abort(), 100);
    await vi.advanceTimersByTimeAsync(150);
    await observed;
  });
});

describe('phase 5b durable conversation mappings (v1.2 operations)', () => {
  it('GET /api/v1/sessions maps to session.list and answers the shared SessionSummary shape', async () => {
    const { calls } = installCarrier((call, key) =>
      call.operation === 'session.list'
        ? resultEnvelope(key, {
            sessions: [
              {
                sessionId: '0192abba-0000-7000-8000-000000000010',
                title: 'durable conversation',
                lifecycle: 'open',
                revision: 1,
                mainRunId: null,
                createdAt: '2026-10-23T00:00:00.000Z',
                updatedAt: '2026-10-23T00:00:00.000Z'
              }
            ],
            nextCursor: null
          })
        : describeResult(key)
    );
    const response = await handleMobileNativeApiRequest('GET', '/api/v1/sessions');
    expect(response?.status).toBe(200);
    const body = (await response?.json()) as { sessions: Record<string, unknown>[] };
    expect(body.sessions).toEqual([
      {
        id: '0192abba-0000-7000-8000-000000000010',
        title: 'durable conversation',
        lifecycle: 'open',
        revision: 1,
        mainRunId: null,
        createdAt: '2026-10-23T00:00:00.000Z',
        updatedAt: '2026-10-23T00:00:00.000Z'
      }
    ]);
    expect(calls.map((call) => call.operation)).toContain('session.list');
  });

  it('a malformed session.list result is a typed transport failure, never a fake list', async () => {
    installCarrier((call, key) =>
      call.operation === 'session.list'
        ? resultEnvelope(key, { sessions: 'nope' })
        : describeResult(key)
    );
    const response = await handleMobileNativeApiRequest('GET', '/api/v1/sessions');
    expect(response?.status).toBe(503);
    expect((await errorBody(response)).error.code).toBe('mobile_native_transport_failed');
  });

  it('GET/POST /api/self/v1/models/default round-trips model.settings.get/save; available stays honest false', async () => {
    const { calls } = installCarrier((call, key) =>
      call.operation === 'model.settings.get'
        ? resultEnvelope(key, {
            defaultModelId: 'model-echo-1',
            defaultModelName: 'Echo',
            providers: []
          })
        : call.operation === 'model.settings.save'
          ? resultEnvelope(key, { defaultModelId: 'model-echo-1', defaultModelName: 'Echo' })
          : describeResult(key)
    );
    const read = await handleMobileNativeApiRequest('GET', '/api/self/v1/models/default');
    expect(read?.status).toBe(200);
    expect(await read?.json()).toEqual({
      defaultModelId: 'model-echo-1',
      effectiveModelId: 'model-echo-1',
      displayName: 'Echo',
      available: false
    });

    const write = await handleMobileNativeApiRequest(
      'POST',
      '/api/self/v1/models/default',
      undefined,
      { defaultModelId: 'model-echo-1', apiKey: 'sk-never-forwarded' }
    );
    expect(write?.status).toBe(200);
    // The bridge payload carries ONLY the frozen field — an apiKey never
    // crosses, even if the caller set one in the HTTP body.
    const save = calls.find((call) => call.operation === 'model.settings.save');
    expect(save?.payload).toEqual({ defaultModelId: 'model-echo-1' });
  });

  it('GET /api/self/v1/agent-center/agents maps the native built-in into the shared catalog view', async () => {
    installCarrier((call, key) =>
      call.operation === 'agent.catalog'
        ? resultEnvelope(key, {
            agents: [
              {
                id: 'keeco-agent',
                name: 'KeeCo Agent',
                description: 'built-in',
                builtIn: true,
                executionAvailable: false,
                missing: ['model_execution_stream']
              }
            ]
          })
        : describeResult(key)
    );
    const response = await handleMobileNativeApiRequest(
      'GET',
      '/api/self/v1/agent-center/agents'
    );
    expect(response?.status).toBe(200);
    const body = (await response?.json()) as {
      data: { id: string; name: string; source: string; status: string }[];
      total: number;
    };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      id: 'keeco-agent',
      name: 'KeeCo Agent',
      source: 'builtin',
      // Honest availability: the entry reports executionAvailable:false, so
      // the card is disabled — the mapping never synthesizes 'enabled'.
      status: 'disabled'
    });
    expect(body.total).toBe(1);
  });
});
