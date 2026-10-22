import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_NATIVE_BRIDGE_PROTOCOL_MAJOR,
  MOBILE_NATIVE_BRIDGE_PROTOCOL_MINOR
} from '@keeco/contracts/mobile-native-bridge';
import {
  claimNativeBack,
  useNativeBackIntentController,
  useNativeOverlayBackClaim,
  useNativeRouteBackClaim
} from './useNativeBackIntent';

/**
 * Client half of the hardware BACK adapter (bridge v1.4). These pin the real
 * decision contract, not just shapes:
 *  - topmost is by actual OPEN order (not mount order): a modal opened above
 *    a drawer answers first and closes ONLY itself — and once it actually
 *    CLOSES, the next press falls through to the claim beneath it;
 *  - a claimed press replies consumed:true; no claimant replies
 *    consumed:false (the native side may then run the platform default);
 *  - a claim that THROWS is UNKNOWN: NO reply is sent — and a duplicate
 *    delivery of that same token stays SILENT forever (no second dispatch);
 *  - bounded duplicate replay: repeated delivery of one token (including
 *    interleaved A,B,A) dispatches ONCE per token and resends the SAME
 *    stable answer; each distinct physical press gets a FRESH token;
 *  - an intent older than the shared decision window (queued on a busy JS
 *    thread) is refused WITHOUT action and WITHOUT reply;
 *  - without a carrier the module is inert (web/desktop default unchanged).
 */

const harness = vi.hoisted(() => ({
  calls: [] as Array<{ operation: string; payload: Record<string, unknown> | null }>,
  listeners: [] as Array<(event: unknown) => void>
}));

function installCarrier(): void {
  harness.calls = [];
  const carrier = {
    request: (envelope: {
      key: string;
      operation: string;
      payload: Record<string, unknown> | null;
    }) => {
      harness.calls.push({ operation: envelope.operation, payload: envelope.payload });
      return Promise.resolve({
        kind: 'result',
        protocol: {
          major: MOBILE_NATIVE_BRIDGE_PROTOCOL_MAJOR,
          minor: MOBILE_NATIVE_BRIDGE_PROTOCOL_MINOR
        },
        key: envelope.key,
        result: { acknowledged: true }
      });
    },
    onEvent: (listener: (event: unknown) => void) => {
      harness.listeners.push(listener);
      return () => {
        const at = harness.listeners.indexOf(listener);
        if (at >= 0) harness.listeners.splice(at, 1);
      };
    }
  };
  vi.stubGlobal('__keecoNativeBridge', carrier);
}

function pushIntent(requestId = 'nbk-0123456789abcdef', issuedAt = Date.now()): void {
  for (const listener of [...harness.listeners]) {
    listener({ kind: 'navigation.back', requestId, issuedAt });
  }
}

let closedBy = '';
let routePops = 0;
let routeConsumed: boolean | undefined;

function OverlayProbe({ open, name }: { open: boolean; name: string }) {
  useNativeOverlayBackClaim(open, () => {
    closedBy = name;
  });
  return null;
}

function RouteProbe({ consume }: { consume: () => boolean }) {
  useNativeRouteBackClaim(consume);
  return null;
}

function ControllerProbe() {
  useNativeBackIntentController();
  return null;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  harness.calls = [];
  harness.listeners = [];
  closedBy = '';
  routePops = 0;
  routeConsumed = undefined;
});

describe('useNativeBackIntent', () => {
  it('is inert without a carrier: no subscription, no request', () => {
    render(
      <>
        <ControllerProbe />
        <OverlayProbe open name="sheet" />
      </>
    );
    expect(harness.listeners).toHaveLength(0);
    expect(harness.calls).toHaveLength(0);
  });

  it('answers the actually-topmost claim (open order, not mount order)', async () => {
    installCarrier();
    const drawer = render(
      <>
        <ControllerProbe />
        <OverlayProbe open name="drawer" />
      </>
    );
    // The modal opens LATER (higher open order) while the drawer stays open.
    const modal = render(<OverlayProbe open name="modal" />);
    await act(async () => {
      pushIntent();
    });
    expect(closedBy).toBe('modal');
    await vi.waitFor(() => expect(harness.calls).toHaveLength(1));
    expect(harness.calls[0]?.payload).toEqual({
      requestId: 'nbk-0123456789abcdef',
      consumed: true
    });
    // Actually CLOSE the modal (its claim releases): the next DISTINCT press
    // (fresh token) must fall through to the drawer beneath it.
    modal.unmount();
    closedBy = '';
    await act(async () => {
      pushIntent('nbk-fedcba9876543210');
    });
    expect(closedBy).toBe('drawer');
    drawer.unmount();
  });

  it('never dispatches to claims that are not open, and reports unconsumed with none', async () => {
    installCarrier();
    const { rerender } = render(
      <>
        <ControllerProbe />
        <OverlayProbe open={false} name="sheet" />
      </>
    );
    await act(async () => {
      pushIntent();
    });
    expect(closedBy).toBe('');
    await vi.waitFor(() => expect(harness.calls).toHaveLength(1));
    expect(harness.calls[0]?.payload?.consumed).toBe(false);
    // Opening the claim re-arms it; a retained hidden component stays inert.
    await act(async () =>
      rerender(
        <>
          <ControllerProbe />
          <OverlayProbe open name="sheet" />
        </>
      )
    );
    await act(async () => {
      pushIntent('nbk-fedcba9876543210');
    });
    expect(closedBy).toBe('sheet');
    expect(harness.calls[1]?.payload?.consumed).toBe(true);
  });

  it('treats a throwing claim as UNKNOWN: no reply, and duplicates stay silent', async () => {
    installCarrier();
    // A REAL claim whose owner throws (the genuinely-broken-owner case).
    const release = claimNativeBack(() => {
      throw new Error('owner error');
    });
    render(<ControllerProbe />);
    await act(async () => {
      pushIntent();
    });
    // The claim throws: UNKNOWN must reach the native side as SILENCE (its
    // deadline preserves the app) — never consumed:false, which would exit.
    await act(async () => {});
    expect(harness.calls).toHaveLength(0);
    // A duplicate of the UNKNOWN token never re-dispatches (the throwing
    // owner's side effects must not repeat) and never answers late.
    await act(async () => {
      pushIntent();
      pushIntent();
    });
    expect(harness.calls).toHaveLength(0);
    release();
  });

  it('dispatches a duplicate intent ONCE and resends the same stable answer', async () => {
    installCarrier();
    render(
      <>
        <ControllerProbe />
        <OverlayProbe open name="sheet" />
      </>
    );
    await act(async () => {
      pushIntent();
      pushIntent(); // duplicate delivery of the same token
      pushIntent();
    });
    expect(closedBy).toBe('sheet');
    expect(harness.calls).toHaveLength(3); // three identical stable replies
    for (const call of harness.calls) {
      expect(call.payload).toEqual({
        requestId: 'nbk-0123456789abcdef',
        consumed: true
      });
    }
  });

  it('replays the SAME answers across an interleaved A,B,A duplicate sequence', async () => {
    installCarrier();
    let closes = 0;
    const release = claimNativeBack(() => {
      closes += 1;
      return true;
    });
    render(<ControllerProbe />);
    // A closes the owner; B has no claimant (consumed:false); A AGAIN must
    // replay A's stored answer without dispatching again.
    await act(async () => {
      pushIntent('nbk-aaaaaaaaaaaaaaaa');
    });
    release(); // the owner closed after the first press
    await act(async () => {
      pushIntent('nbk-bbbbbbbbbbbbbbbb');
      pushIntent('nbk-aaaaaaaaaaaaaaaa');
    });
    expect(closes).toBe(1); // A dispatched once, despite the A,B,A delivery
    expect(harness.calls).toHaveLength(3);
    expect(harness.calls[0]?.payload).toEqual({
      requestId: 'nbk-aaaaaaaaaaaaaaaa',
      consumed: true
    });
    expect(harness.calls[1]?.payload).toEqual({
      requestId: 'nbk-bbbbbbbbbbbbbbbb',
      consumed: false
    });
    expect(harness.calls[2]?.payload).toEqual({
      requestId: 'nbk-aaaaaaaaaaaaaaaa',
      consumed: true
    });
  });

  it('at bounded capacity never evicts an unexpired decision: overflow fails CLOSED', async () => {
    installCarrier();
    let closes = 0;
    const release = claimNativeBack(() => {
      closes += 1;
      return true;
    });
    render(<ControllerProbe />);
    // Eight DISTINCT tokens, all inside the decision window (the test runs
    // far faster than 350 ms): every one dispatches once and is remembered.
    const tokens = [
      'nbk-1111111111111111',
      'nbk-2222222222222222',
      'nbk-3333333333333333',
      'nbk-4444444444444444',
      'nbk-5555555555555555',
      'nbk-6666666666666666',
      'nbk-7777777777777777',
      'nbk-8888888888888888'
    ];
    for (const token of tokens) {
      await act(async () => {
        pushIntent(token);
      });
    }
    expect(closes).toBe(8);
    expect(harness.calls).toHaveLength(8);
    // The NINTH distinct token finds the cache full of UNEXPIRED decisions:
    // it must NOT evict a valid one and must NOT dispatch — silence (UNKNOWN)
    // is the only fail-closed answer.
    await act(async () => {
      pushIntent('nbk-9999999999999999');
    });
    expect(closes).toBe(8);
    expect(harness.calls).toHaveLength(8);
    // REPLAY of the FIRST token: still remembered (capacity never evicted
    // it), so it replays the SAME stable answer WITHOUT re-executing.
    await act(async () => {
      pushIntent(tokens[0]);
    });
    expect(closes).toBe(8);
    expect(harness.calls).toHaveLength(9);
    expect(harness.calls[8]?.payload).toEqual({
      requestId: 'nbk-1111111111111111',
      consumed: true
    });
    release();
  });

  it('refuses an intent older than the decision window: no action, no reply', async () => {
    installCarrier();
    render(
      <>
        <ControllerProbe />
        <OverlayProbe open name="sheet" />
      </>
    );
    const stale = Date.now() - 10_000;
    await act(async () => {
      pushIntent('nbk-cccccccccccccccc', stale);
    });
    await act(async () => {});
    // The native side already cleared this intent as UNKNOWN: a stale event
    // queued on a busy JS thread must not mutate UI after the fact, and must
    // not answer a token whose press is already decided.
    expect(closedBy).toBe('');
    expect(harness.calls).toHaveLength(0);
    // The stale token stays refused on redelivery too.
    await act(async () => {
      pushIntent('nbk-cccccccccccccccc', stale);
    });
    expect(closedBy).toBe('');
    expect(harness.calls).toHaveLength(0);
    // A FRESH press still consults normally afterwards.
    await act(async () => {
      pushIntent('nbk-dddddddddddddddd');
    });
    expect(closedBy).toBe('sheet');
    await vi.waitFor(() => expect(harness.calls).toHaveLength(1));
    expect(harness.calls[0]?.payload).toEqual({
      requestId: 'nbk-dddddddddddddddd',
      consumed: true
    });
  });

  it('asks the route claim only when no overlay is open; one pop per intent', async () => {
    installCarrier();
    const { rerender } = render(
      <>
        <ControllerProbe />
        <RouteProbe
          consume={() => {
            routePops += 1;
            routeConsumed = true;
            return true;
          }}
        />
        <OverlayProbe open name="sheet" />
      </>
    );
    await act(async () => {
      pushIntent();
    });
    expect(routePops).toBe(0); // the overlay outranks the route claim
    expect(closedBy).toBe('sheet');
    // Actually CLOSE the overlay (its claim releases) before the next press:
    // with a topmost overlay open the route claim must NOT be asked at all.
    await act(async () =>
      rerender(
        <>
          <ControllerProbe />
          <RouteProbe
            consume={() => {
              routePops += 1;
              routeConsumed = true;
              return true;
            }}
          />
          <OverlayProbe open={false} name="sheet" />
        </>
      )
    );
    // A DISTINCT second press carries a FRESH token; its duplicate must not
    // pop the route twice.
    await act(async () => {
      pushIntent('nbk-fedcba9876543210');
      pushIntent('nbk-fedcba9876543210');
    });
    expect(routePops).toBe(1);
    expect(routeConsumed).toBe(true);
    expect(harness.calls[2]?.payload?.consumed).toBe(true);
  });

  it('forwards the route claim’s unconsumed verdict unchanged (platform default back)', async () => {
    installCarrier();
    render(
      <>
        <ControllerProbe />
        <RouteProbe
          consume={() => {
            routeConsumed = false;
            return false;
          }}
        />
      </>
    );
    await act(async () => {
      pushIntent();
    });
    expect(routeConsumed).toBe(false);
    await vi.waitFor(() => expect(harness.calls).toHaveLength(1));
    expect(harness.calls[0]?.payload?.consumed).toBe(false);
  });
});
