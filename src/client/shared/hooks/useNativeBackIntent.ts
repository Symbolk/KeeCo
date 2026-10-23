import { useEffect, useRef } from 'react';
import {
  MOBILE_NATIVE_BACK_DECISION_WINDOW_MS,
  createMobileNativeBridge,
  isMobileNativeBackIntentEvent,
  readNativeBridgeCarrier
} from '@keeco/contracts/mobile-native-bridge';

/**
 * Hardware BACK intent adapter, client half (mobile native-bridge v1.4).
 *
 * A native host that owns the back key pushes ONE typed `navigation.back`
 * intent (host-minted `nbk-` token + `issuedAt`) to the carrier's event
 * listeners. This module asks the topmost back CLAIM and answers through the
 * normal bridge request path (`navigation.back.consume`). It is deliberately
 * FINITE: not a navigation API, not a second router authority, and never an
 * eval channel.
 *
 * Claim ownership (where the real authority lives):
 *  - shared overlays claim through their own components
 *    (src/client/components/basic/Overlays.tsx) — a Drawer/Modal claims while
 *    it is OPEN, and the press goes through the SAME cancel/close path the
 *    mask, close button and keyboard affordances use (or is consumed WITHOUT
 *    closing when the overlay is nondismissible), so existing guards decide
 *    the outcome; per-page registrations are deliberately absent;
 *  - the route claim (useNativeRouteBackClaim) is registered once by the
 *    shared layout host and pops the EXISTING router at most once, honoring
 *    the existing draft/document guards; it answers only when NO overlay is
 *    open;
 *  - imperative antd confirm/info/… modals claim imperatively at call time
 *    (claimNativeBack) and release when they close.
 *
 * Topmost is by actual OPEN order (a monotonic sequence stamped when a claim
 * opens), not component mount order — a Modal opened above a Drawer answers
 * first and closes ONLY itself; retained hidden surfaces never claim.
 *
 * Answer semantics (matching the native adapter's honest decision rules):
 *  - a claimed press replies consumed:true (the owner handled it, whether it
 *    closed is the owner's own guarded decision);
 *  - a press with NO claimant replies consumed:false — the native side then
 *    runs the platform default back;
 *  - a claim that THROWS is an UNKNOWN outcome: NO reply is sent at all, the
 *    native deadline treats unknown as "preserve the app, allow retry", and
 *    never as a license to exit;
 *  - every decided intent is REMEMBERED (bounded window): duplicate delivery
 *    of the same token — including interleaved A,B,A sequences — resends the
 *    SAME stable answer (or stays silent for a remembered unknown) and never
 *    dispatches a second time, so a duplicate press can never close another
 *    overlay or pop the route again. A still-valid decision is never evicted
 *    for capacity; a press that cannot be recorded fails CLOSED (silent
 *    UNKNOWN, no dispatch) instead of risking double execution;
 *  - an intent older than the shared decision window is NOT acted on: the
 *    native side has already cleared it as UNKNOWN, so a stale event queued
 *    on a busy JS thread must not mutate UI after the fact.
 *
 * Web/desktop default is unchanged by construction: without a carrier the
 * controller subscribes to nothing and claims are never asked. The contract
 * makes no assumption that a host implements the pushes — a host that never
 * sends one (an older iOS build speaking v1.2/1.3) changes nothing here. The
 * same contract is usable by any future iOS host without a platform fork.
 */

/** A back claim: priority is read at dispatch (open-order, higher = topmost). */
interface NativeBackClaim {
  readonly priority: () => number;
  readonly consume: () => boolean;
}

const claims: NativeBackClaim[] = [];
let claimSeq = 0;

function topClaim(): NativeBackClaim | undefined {
  let top: NativeBackClaim | undefined;
  for (const claim of claims) {
    if (top === undefined || claim.priority() > top.priority()) top = claim;
  }
  return top;
}

/** UNKNOWN means "no reply" — the native side must preserve, never exit. */
type NativeBackDecision = { consumed: boolean } | { unknown: true };

function dispatchNativeBackIntent(): NativeBackDecision {
  const top = topClaim();
  if (top === undefined) return { consumed: false };
  try {
    return { consumed: top.consume() };
  } catch {
    // An owner that errored did not safely consume the press; claiming a
    // refusal on its behalf could exit the app over a dirty document.
    return { unknown: true };
  }
}

/**
 * Imperative claim for overlays mounted outside React's tree (antd
 * confirm/info/…). Returns the release function; a claim that is never
 * released keeps consuming presses, so callers MUST release on close.
 */
export function claimNativeBack(consume: () => boolean): () => void {
  const priority = ++claimSeq;
  const claim: NativeBackClaim = { priority: () => priority, consume };
  claims.push(claim);
  return () => {
    const at = claims.indexOf(claim);
    if (at >= 0) claims.splice(at, 1);
  };
}

/**
 * Claims hardware BACK presses while [open] is true. [act] runs through a
 * latest-ref and is the SAME path the overlay's mask, keyboard and close
 * affordances use — its guards decide whether the overlay actually closes
 * (or whether the press is consumed without closing at all). Re-opening
 * re-stamps the priority, so the claim tracks actual open order.
 */
export function useNativeOverlayBackClaim(open: boolean, act: (() => void) | undefined): void {
  const actRef = useRef(act);
  actRef.current = act;
  const seqRef = useRef(0);
  useEffect(() => {
    if (!open) return;
    seqRef.current = ++claimSeq;
    const claim: NativeBackClaim = {
      priority: () => seqRef.current,
      consume: () => {
        actRef.current?.();
        return true;
      }
    };
    claims.push(claim);
    return () => {
      const at = claims.indexOf(claim);
      if (at >= 0) claims.splice(at, 1);
    };
  }, [open]);
}

// ---------------------------------------------------------------------------
// Route back: the EXISTING router's own history index is the only authority
// ---------------------------------------------------------------------------

/**
 * React Router's createBrowserHistory tracks its own entry index inside the
 * REAL browser history state (`history.state.idx`) — this reads that index
 * from the router the app already uses; no second stack is kept anywhere.
 * Returns null when no index exists (a memory router in tests, a host
 * without browser history): "owned route back" can never be proven there.
 */
function readRouterHistoryIndex(): number | null {
  const state = window.history.state as { idx?: unknown } | null;
  if (state === null || typeof state !== 'object') return null;
  const idx = state.idx;
  return typeof idx === 'number' && Number.isSafeInteger(idx) ? idx : null;
}

/**
 * The router index the app's UI was mounted at. Captured ONCE (module
 * lifetime — the workspace shell mounts at app start and layout REMOUNTS
 * must not forget entries the real history still owns) and reset only in
 * tests. Entries BELOW the baseline are not the app's (a deep link that
 * landed on an existing tab history, a fresh task root): the app never
 * pops them.
 */
let routeBackBaselineIdx: number | undefined;

/** Test seam: forget the captured baseline so a fresh session can be simulated. */
export function resetNativeRouteBackBaselineForTest(): void {
  routeBackBaselineIdx = undefined;
}

/**
 * Whether the EXISTING router has an app-owned entry to pop: the CURRENT
 * index is strictly above the mount baseline. A REPLACE at root leaves the
 * index unchanged (no phantom back entry); a POP below the baseline is
 * impossible because the app only pushes above it.
 */
export function hasOwnedRouteBack(): boolean {
  const idx = readRouterHistoryIndex();
  if (idx === null) return false;
  if (routeBackBaselineIdx === undefined) routeBackBaselineIdx = idx;
  return idx > routeBackBaselineIdx;
}

/**
 * The route-level claim, registered once by the shared layout host. It is
 * asked only when no overlay is open (priority below every overlay claim).
 * [consume] returns true when it consumed the press (an owned route back, or
 * a refusal from the existing draft/document guard authority), false only
 * when the existing router has no owned route back and nothing refused.
 */
export function useNativeRouteBackClaim(consume: () => boolean): void {
  const consumeRef = useRef(consume);
  consumeRef.current = consume;
  useEffect(() => {
    // Capture the app's history baseline at claim MOUNT (app start): reading
    // it lazily at press time would mistake pushes made since startup for
    // the baseline itself. The module singleton survives layout remounts.
    if (routeBackBaselineIdx === undefined) {
      const idx = readRouterHistoryIndex();
      if (idx !== null) routeBackBaselineIdx = idx;
    }
    const claim: NativeBackClaim = {
      priority: () => -1,
      consume: () => consumeRef.current()
    };
    claims.push(claim);
    return () => {
      const at = claims.indexOf(claim);
      if (at >= 0) claims.splice(at, 1);
    };
  }, []);
}

// ---------------------------------------------------------------------------
// Controller: the ONE subscription answering host intents
// ---------------------------------------------------------------------------

/**
 * How many distinct recent intents are remembered for stable duplicate
 * replies. Bounded so interleaved presses (A,B,A) replay the SAME answer
 * without unbounded memory. Capacity NEVER evicts a decision that is still
 * inside the window — evicting one would let its token re-execute (A..I,A
 * within the window could close the same overlay twice). Only EXPIRED
 * entries are reclaimed (their tokens can no longer validly replay), and a
 * full cache with nothing expired FAILS CLOSED: the press is treated as
 * UNKNOWN (silent, no dispatch) rather than risking a double execution.
 */
const REMEMBERED_INTENTS = 8;

type RememberedIntent = ({ consumed: boolean } | { unknown: true }) & {
  issuedAt: number;
};

/**
 * Subscribes to the carrier's back intents. Mounted exactly once by the
 * application shell; without a carrier (every browser/desktop context) this
 * subscribes to nothing. ONE bridge adapter is created for the subscription's
 * lifetime — no per-press adapter or listener is leaked — and the reply is
 * only the page's report: the native side owns the deadline and the default
 * back, so a failed/late reply settles nothing here.
 */
export function useNativeBackIntentController(): void {
  useEffect(() => {
    const carrier = readNativeBridgeCarrier(globalThis);
    if (carrier === null || typeof carrier.onEvent !== 'function') return;
    const bridge = createMobileNativeBridge({ carrier });
    const remembered = new Map<string, RememberedIntent>();
    // Prune EXPIRED entries (their tokens can no longer validly replay — a
    // redelivery would be refused as stale anyway) and report whether room
    // remains. Called BEFORE dispatching: a press that cannot be recorded
    // must not act, or a duplicate delivery would act a second time.
    const hasRoomForNewIntent = (): boolean => {
      const now = Date.now();
      for (const [id, entry] of remembered) {
        if (now - entry.issuedAt > MOBILE_NATIVE_BACK_DECISION_WINDOW_MS) {
          remembered.delete(id);
        }
      }
      return remembered.size < REMEMBERED_INTENTS;
    };
    const answer = (reply: { requestId: string; consumed: boolean }) => {
      void bridge
        .request('navigation.back.consume', reply, { timeoutMs: 1000 })
        .catch(() => undefined);
    };
    const stop = carrier.onEvent((event) => {
      if (!isMobileNativeBackIntentEvent(event)) return;
      // Already decided: resend the SAME stable answer (bounded idempotency
      // across interleaved A,B,A duplicates); a remembered UNKNOWN stays
      // silent — a second dispatch could close another overlay or pop the
      // route again, or repeat a throwing owner's side effects.
      const prior = remembered.get(event.requestId);
      if (prior !== undefined) {
        if ('consumed' in prior) answer({ requestId: event.requestId, consumed: prior.consumed });
        return;
      }
      // Bounded capacity, fail CLOSED: with the cache full of unexpired
      // decisions, an additional distinct token is NOT dispatched (and its
      // would-be entry does not evict a still-valid decision): silence is
      // UNKNOWN — preserve, allow retry — never a double execution.
      if (!hasRoomForNewIntent()) return;
      // Validity: the native side clears a pending intent after the shared
      // decision window; acting on an older one (queued on a busy JS thread)
      // would desynchronize the page from the adapter's own decision. The
      // stale token's reply would be refused anyway — never act, never reply.
      if (Date.now() - event.issuedAt > MOBILE_NATIVE_BACK_DECISION_WINDOW_MS) {
        remembered.set(event.requestId, { unknown: true, issuedAt: event.issuedAt });
        return;
      }
      const decision = dispatchNativeBackIntent();
      if ('unknown' in decision) {
        remembered.set(event.requestId, { unknown: true, issuedAt: event.issuedAt });
        return; // no reply: unknown never exits
      }
      remembered.set(event.requestId, { consumed: decision.consumed, issuedAt: event.issuedAt });
      answer({ requestId: event.requestId, consumed: decision.consumed });
    });
    return () => {
      remembered.clear();
      if (typeof stop === 'function') stop();
    };
  }, []);
}
