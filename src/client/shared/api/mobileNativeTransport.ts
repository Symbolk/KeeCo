/**
 * Mobile trusted-host API transport (phase 5a, 2026-10-23).
 *
 * The shared UI's ONE seam to the native trusted host: when this app runs
 * inside the verified native container (Android WebView + the KeeCo trusted
 * engine), a bounded set of API paths is answered by REAL native operations
 * over the platform-neutral native bridge carrier
 * (`window.__keecoNativeBridge`, mobile native-bridge protocol v1.x); every
 * path that has no trusted backing yet answers a TYPED 503 unavailability —
 * never an empty fake success, never a localhost fetch that cannot work.
 *
 * Protocol/client reuse, not re-implementation: every envelope, deadline,
 * cancellation and validation rule comes from the ONE shared contract module
 * `@keeco/contracts/mobile-native-bridge` — the same validator and client
 * adapter the mobile workspace's own host seam compiles against (its
 * `apps/mobile/src/native-bridge.ts` is a thin re-export of the same module).
 * This file maps HTTP paths to bridge operations and bridge failures to typed
 * 503 bodies; it owns no wire rules of its own.
 *
 * Activation is capability-derived, not presence-derived: a carrier alone
 * proves nothing. The transport activates only after `host.describe` reports
 * the `verified_mobile_runtime` capability true. Before that (the native
 * lifecycle coordinator is still converging) mapped AND unmapped `/api`
 * requests answer the same typed 503 so the UI honestly shows
 * loading/unavailable and retries — exactly the web behavior for a backend
 * that is temporarily down.
 *
 * Web/Electron default is UNCHANGED: no carrier ⇒ no transport ⇒ every
 * request flows through the original fetch path. Carrier ABSENCE is never
 * cached — it is re-read on every request — so a browser stays on the fetch
 * path and a carrier that appears later is picked up, while a carrier that
 * vanishes mid-session degrades to the honest typed failures below rather
 * than a silent fake fetch.
 *
 * What this module deliberately is NOT:
 * - Not a generic native fetch/SQL/eval proxy. Only the frozen operations
 *   `host.describe`, `account.bootstrap`, `account.current` exist here, each
 *   with a strict payload; there is no pass-through of URLs, paths or
 *   arbitrary methods.
 * - Not an account authority. `accountId`, owner user id, tenant, roles all
 *   come from the trusted engine's sanitized view of the REAL identity
 *   record; this module maps shapes only and fabricates nothing. No admin
 *   role or grant is invented here.
 */

import {
  MOBILE_NATIVE_BRIDGE_DEFAULT_DEADLINE_MS,
  MobileNativeBridgeError,
  createMobileNativeBridge,
  readNativeBridgeCarrier,
  type MobileNativeBridge,
  type MobileNativeBridgeCarrier
} from '@keeco/contracts/mobile-native-bridge';

/** Re-probe an un-ready host at most this often (readiness converges async). */
const REPROBE_INTERVAL_MS = 500;

/** The trusted engine's sanitized account view (TRUSTED-ABI.md §4, v1.0+). */
interface NativeAccountView {
  accountId: string;
  displayName: string;
  email: string;
  ownerUser: {
    userId: string;
    tenantId: string;
    email: string;
    displayName: string;
    status: string;
    roles: string[];
  } | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// -- activation ------------------------------------------------------------

/**
 * Cached `host.describe` verdict, BOUND TO THE CARRIER OBJECT it was earned
 * from (identity comparison): a replaced carrier — new WebView injection,
 * generation change, or any other swap — earns NOTHING from the previous
 * carrier's handshake and must describe itself. A host still converging is
 * re-probed at most every REPROBE_INTERVAL_MS so the UI does not hammer the
 * trusted lifecycle coordinator, while a READY verdict is equally
 * short-lived — the native side can suspend under us at any moment. Carrier
 * ABSENCE bypasses the cache entirely (the fetch path resumes), so nothing
 * needs explicit clearing on disappearance.
 */
let readyCache:
  | { carrier: MobileNativeBridgeCarrier; ready: boolean; until: number }
  | undefined;

function resetReadyCache(): void {
  readyCache = undefined;
}

function isMobileNativeBridgeError(error: unknown): error is MobileNativeBridgeError {
  return error instanceof MobileNativeBridgeError;
}

/**
 * Caller abort surfacing: rethrown, never converted to a 503 — the shared
 * client keeps fetch abort semantics end to end. Nothing here claims native
 * execution stopped; the bridge's own fixed detail already stated honestly
 * whether the host was asked to cancel.
 */
function callerAborted(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('the mobile native request was aborted', 'AbortError');
  }
  const error = new Error('the mobile native request was aborted');
  error.name = 'AbortError';
  return error;
}

/**
 * Handshake classification. A carrier that EXISTS but cannot produce a valid
 * `host.describe` answer — foreign protocol major, mismatched/foreign
 * correlation key, garbage envelope, or a carrier that never answers within
 * the deadline — is a TRANSPORT failure, not "not ready": the difference is
 * user-visible honesty (broken vs. still starting) and it must never be
 * silently swallowed into the unavailable state.
 */
async function describeTransport(
  carrier: MobileNativeBridgeCarrier,
  signal: AbortSignal | undefined
): Promise<{ ready: true; bridge: MobileNativeBridge } | { ready: false; transportFailed: boolean }> {
  const bridge = createMobileNativeBridge({ carrier });
  try {
    const handshake = await bridge.describe({
      ...(signal !== undefined ? { signal } : {}),
      timeoutMs: MOBILE_NATIVE_BRIDGE_DEFAULT_DEADLINE_MS
    });
    const ready = handshake.description.capabilities['verified_mobile_runtime'] === true;
    return ready ? { ready: true, bridge } : { ready: false, transportFailed: false };
  } catch (error) {
    // A caller abort during the HANDSHAKE propagates like any other abort —
    // it is not a transport verdict about the host.
    if (
      isMobileNativeBridgeError(error) &&
      error.code === 'mobile_bridge_cancelled' &&
      (signal === undefined || signal.aborted)
    ) {
      throw callerAborted();
    }
    if (!isMobileNativeBridgeError(error)) return { ready: false, transportFailed: true };
    if (error.code === 'mobile_bridge_operation_unavailable') {
      return { ready: false, transportFailed: false };
    }
    return { ready: false, transportFailed: true };
  }
}

// -- typed responses --------------------------------------------------------

const UNAVAILABLE_STATUS = 503;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === UNAVAILABLE_STATUS ? 'Mobile Native Unavailable' : 'OK',
    headers: { 'content-type': 'application/json', 'x-keeco-transport': 'mobile-native' }
  });
}

/** Typed unavailability for everything without a trusted backing yet. */
function unavailableResponse(path: string): Response {
  return jsonResponse(UNAVAILABLE_STATUS, {
    error: {
      code: 'mobile_native_unavailable',
      message: '此能力尚未接入移动端受信宿主',
      path
    }
  });
}

function transportFailureResponse(path: string): Response {
  return jsonResponse(UNAVAILABLE_STATUS, {
    error: {
      code: 'mobile_native_transport_failed',
      message: '移动端受信宿主暂时无法应答，请稍后重试',
      path
    }
  });
}

function readAccountView(raw: unknown): NativeAccountView | null {
  if (!isObject(raw)) return null;
  const accountId = raw['accountId'];
  const displayName = raw['displayName'];
  const email = raw['email'];
  if (typeof accountId !== 'string' || typeof displayName !== 'string') return null;
  const owner = raw['ownerUser'];
  if (owner === null) {
    return { accountId, displayName, email: typeof email === 'string' ? email : '', ownerUser: null };
  }
  if (
    !isObject(owner) ||
    typeof owner['userId'] !== 'string' ||
    typeof owner['tenantId'] !== 'string' ||
    typeof owner['email'] !== 'string' ||
    typeof owner['displayName'] !== 'string' ||
    typeof owner['status'] !== 'string' ||
    !Array.isArray(owner['roles']) ||
    !owner['roles'].every((role) => typeof role === 'string')
  ) {
    return null;
  }
  return {
    accountId,
    displayName,
    email: typeof email === 'string' ? email : '',
    ownerUser: {
      userId: owner['userId'],
      tenantId: owner['tenantId'],
      email: owner['email'],
      displayName: owner['displayName'],
      status: owner['status'],
      roles: owner['roles']
    }
  };
}

/**
 * The shared `/me` view derived ONLY from the trusted account view: the
 * owner-user row the identity authority itself reported. There is no role
 * synthesis and no fallback identity here; a missing owner projection is the
 * caller's typed unavailability, never a guessed user.
 */
function meResponseFromAccount(view: NativeAccountView): Response | null {
  const owner = view.ownerUser;
  if (owner === null) return null;
  return jsonResponse(200, {
    productSurface: 'application' as const,
    accountId: view.accountId,
    id: owner.userId,
    tenantId: owner.tenantId,
    email: owner.email,
    displayName: owner.displayName,
    status: owner.status,
    roles: owner.roles
  });
}

/**
 * Maps a bridge failure on a MAPPED operation to a typed 503. The ladder:
 *  - the operation is honestly not backed right now (host not READY, engine
 *    admission suspended, or the host asked us to wait) → unavailable;
 *  - the caller aborted → rethrow as a DOMException AbortError so the shared
 *    client keeps the exact fetch abort semantics (nothing is claimed about
 *    native execution, which the bridge already reported honestly);
 *  - anything else (transport, protocol, malformed, deadline, oversize,
 *    handler failure) → transport failure.
 */
function bridgeFailureResponse(error: unknown, path: string): Response {
  if (
    isMobileNativeBridgeError(error) &&
    error.code === 'mobile_bridge_cancelled'
  ) {
    throw callerAborted();
  }
  if (
    isMobileNativeBridgeError(error) &&
    error.code === 'mobile_bridge_operation_unavailable'
  ) {
    return unavailableResponse(path);
  }
  return transportFailureResponse(path);
}

// -- the transport seam -----------------------------------------------------

/**
 * Answers one shared-API request from the native trusted host, or null when
 * this context has no carrier and the request must flow through the original
 * fetch path (the web/desktop default). Carrier presence is re-read on EVERY
 * call — absence is never cached, so the web default stays byte-for-byte and
 * a carrier injected later is honored.
 *
 * Mapped paths (finite, each backed by a real trusted operation):
 *  - GET  /api/public/v1/auth-mode      → the honest posture of this host
 *  - POST /api/v1/auth/local-default    → trusted `account.bootstrap`
 *  - GET  /api/center/v1/me | /api/v1/me → trusted `account.current`
 * Every other `/api/*` path answers the typed 503 above.
 */
export async function handleMobileNativeApiRequest(
  method: string,
  path: string,
  signal?: AbortSignal
): Promise<Response | null> {
  if (!path.startsWith('/api/')) return null;
  // Abort semantics match fetch: an already-aborted caller never reaches the
  // carrier at all (and a mid-flight abort is propagated from the handshake
  // and the request paths below, never converted into a 503 verdict).
  if (signal?.aborted) throw callerAborted();
  // Re-read every call: no carrier ⇒ the original fetch path (web default,
  // including local-session recover/replay), never a cached absence verdict.
  const carrier = readNativeBridgeCarrier(globalThis);
  if (carrier === null) return null;

  // The cache is valid ONLY for the exact carrier object it was earned from;
  // a swapped carrier always re-describes (a new, unverified carrier must
  // never inherit a previous carrier's READY).
  const cached = readyCache !== undefined && readyCache.carrier === carrier ? readyCache : undefined;
  if (cached === undefined || Date.now() >= cached.until) {
    const verdict = await describeTransport(carrier, signal);
    if (!verdict.ready) {
      readyCache = { carrier, ready: false, until: Date.now() + REPROBE_INTERVAL_MS };
      return verdict.transportFailed ? transportFailureResponse(path) : unavailableResponse(path);
    }
    readyCache = { carrier, ready: true, until: Date.now() + REPROBE_INTERVAL_MS };
  } else if (!cached.ready) {
    return unavailableResponse(path);
  }

  const bridge = createMobileNativeBridge({ carrier });
  const options = {
    ...(signal !== undefined ? { signal } : {}),
    timeoutMs: MOBILE_NATIVE_BRIDGE_DEFAULT_DEADLINE_MS
  };
  const route = `${method} ${path}`;
  try {
    if (route === 'GET /api/public/v1/auth-mode') {
      // This host's real posture: the trusted engine's identity bootstrap IS
      // the local default (SqliteAccountIdentityStore.localDefault).
      return jsonResponse(200, { mode: 'local-default' });
    }
    if (route === 'POST /api/v1/auth/local-default') {
      const view = readAccountView(await bridge.request('account.bootstrap', null, options));
      if (view === null) return transportFailureResponse(path);
      return jsonResponse(200, { accountId: view.accountId });
    }
    if (route === 'GET /api/center/v1/me' || route === 'GET /api/v1/me') {
      const result = await bridge.request('account.current', null, options);
      if (result === null) {
        // No live session in the trusted host: an honest 401, the same wire
        // verdict an expired cookie produces on the web.
        return jsonResponse(401, { error: { code: 'unauthenticated', message: '没有有效会话' } });
      }
      const view = readAccountView(result);
      if (view === null) return transportFailureResponse(path);
      const me = meResponseFromAccount(view);
      return me ?? unavailableResponse(path);
    }
  } catch (error) {
    return bridgeFailureResponse(error, path);
  }
  return unavailableResponse(path);
}

/**
 * True when a native bridge carrier object exists in this context,
 * regardless of readiness. The collaboration runtime uses this to NEVER open
 * its localhost WebSocket inside the native container — the channel has no
 * server there and would only produce an endless reconnect loop; the honest
 * state is a typed refusal until a trusted stream source exists.
 */
export function hasMobileNativeCarrier(): boolean {
  return readNativeBridgeCarrier(globalThis) !== null;
}

/** Test seam: resets the readiness cache so a fresh probe runs. */
export function resetMobileNativeTransportForTest(): void {
  resetReadyCache();
}
