import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useNativeImeVisibility } from './useNativeImeVisibility';

/**
 * Native IME evidence hook (bridge v1.4 `ime.visibility` pushes). The hook is
 * deliberately finite: ONE carrier listener for the caller's mount lifetime,
 * only typed ime.visibility events change state, everything else on the
 * carrier's event vocabulary (stream envelopes, navigation.back intents) is
 * ignored, and without a carrier it stays `undefined` (the caller keeps its
 * honest browser heuristic — nothing is guessed).
 */

function ImeProbe({ onChange }: { onChange: (open: boolean | undefined) => void }) {
  const open = useNativeImeVisibility();
  onChange(open);
  return null;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useNativeImeVisibility', () => {
  it('stays undefined without a carrier: no evidence, no guess', () => {
    const seen: Array<boolean | undefined> = [];
    render(<ImeProbe onChange={(open) => seen.push(open)} />);
    expect(seen).toEqual([undefined]);
  });

  it('reports typed ime.visibility states and ignores the carrier’s other events', async () => {
    const listeners: Array<(event: unknown) => void> = [];
    vi.stubGlobal('__keecoNativeBridge', {
      request: async () => null,
      onEvent: (listener: (event: unknown) => void) => {
        listeners.push(listener);
        return () => {
          const at = listeners.indexOf(listener);
          if (at >= 0) listeners.splice(at, 1);
        };
      }
    });
    const seen: Array<boolean | undefined> = [];
    render(<ImeProbe onChange={(open) => seen.push(open)} />);
    const emit = (event: unknown) => {
      for (const listener of [...listeners]) listener(event);
    };
    await act(async () => {
      emit({
        kind: 'event',
        key: 'nb-1',
        channel: 'nbc-1',
        cursor: 'c1',
        done: false,
        event: null
      });
      emit({ kind: 'navigation.back', requestId: 'nbk-1', issuedAt: Date.now() });
      emit({ kind: 'ime.visibility', open: true });
      emit({ kind: 'ime.visibility' }); // malformed: no boolean open
    });
    expect(seen).toEqual([undefined, true]);
    await act(async () => {
      emit({ kind: 'ime.visibility', open: false });
    });
    expect(seen).toEqual([undefined, true, false]);
  });

  it('stops the ONE carrier subscription on unmount', () => {
    const listeners: Array<(event: unknown) => void> = [];
    vi.stubGlobal('__keecoNativeBridge', {
      request: async () => null,
      onEvent: (listener: (event: unknown) => void) => {
        listeners.push(listener);
        return () => {
          const at = listeners.indexOf(listener);
          if (at >= 0) listeners.splice(at, 1);
        };
      }
    });
    const view = render(<ImeProbe onChange={() => undefined} />);
    expect(listeners).toHaveLength(1);
    view.unmount();
    expect(listeners).toHaveLength(0);
  });

  it('fetches the CURRENT snapshot after subscribing: a remount with the IME already open learns the state without a transition', async () => {
    const listeners: Array<(event: unknown) => void> = [];
    const operations: string[] = [];
    vi.stubGlobal('__keecoNativeBridge', {
      // The Android host behavior under test: a VERIFIED main-frame message
      // (the hook's read-only host.describe) is answered AND elicits the
      // CURRENT IME snapshot push — the IME opened long before this mount,
      // so a push-only hook would never learn it.
      request: async (envelope: { operation: string }) => {
        operations.push(envelope.operation);
        if (envelope.operation === 'host.describe') {
          for (const listener of [...listeners]) {
            listener({ kind: 'ime.visibility', open: true });
          }
          return {
            kind: 'result',
            protocol: { major: 1, minor: 4 },
            key: (envelope as { key?: string }).key ?? 'nb-test',
            result: { protocol: { major: 1, minor: 4 }, capabilities: {} }
          };
        }
        return null;
      },
      onEvent: (listener: (event: unknown) => void) => {
        listeners.push(listener);
        return () => {
          const at = listeners.indexOf(listener);
          if (at >= 0) listeners.splice(at, 1);
        };
      }
    });
    const seen: Array<boolean | undefined> = [];
    render(<ImeProbe onChange={(open) => seen.push(open)} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(operations).toEqual(['host.describe']);
    // The snapshot — not a transition — settled the current open state.
    expect(seen).toEqual([undefined, true]);
    expect(listeners).toHaveLength(1);
  });

  it('stays undefined when the snapshot request fails: no startup failure, no guess', async () => {
    const listeners: Array<(event: unknown) => void> = [];
    vi.stubGlobal('__keecoNativeBridge', {
      request: async () => {
        throw new Error('bridge unavailable');
      },
      onEvent: (listener: (event: unknown) => void) => {
        listeners.push(listener);
        return () => {
          const at = listeners.indexOf(listener);
          if (at >= 0) listeners.splice(at, 1);
        };
      }
    });
    const seen: Array<boolean | undefined> = [];
    render(<ImeProbe onChange={(open) => seen.push(open)} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(seen).toEqual([undefined]);
  });
});
