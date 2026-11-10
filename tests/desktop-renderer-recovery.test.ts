import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RendererRecoveryPolicy,
  recoveryTimestamp,
  confirmMissingRenderer,
  RENDERER_EXIT_CONFIRM_MS,
  type RendererExitSnapshot
} from '../apps/desktop/src/renderer-recovery.js';
import { startupDiagnostic } from '../apps/desktop/src/startup-diagnostic.js';

describe('desktop renderer recovery', () => {
  it('backs off, escalates once and refuses a restart loop across processes', () => {
    let now = 1_000_000;
    const policy = new RendererRecoveryPolicy(0, () => now);
    expect(policy.onFailure('clean-exit')).toEqual({ kind: 'ignore' });
    for (const delayMs of [250, 1000, 3000])
      expect(policy.onFailure('crashed')).toEqual({ kind: 'reload', delayMs });
    expect(policy.onFailure('crashed')).toEqual({ kind: 'restart' });
    expect(policy.onFailure('crashed')).toEqual({ kind: 'ignore' });
    const saved = recoveryTimestamp(JSON.parse(JSON.stringify({ lastRestartAt: now })));
    now += 1000;
    expect(new RendererRecoveryPolicy(saved, () => now).onFailure('launch-failed')).toEqual({
      kind: 'stop'
    });
    now += 300_000;
    expect(new RendererRecoveryPolicy(saved, () => now).onFailure('launch-failed')).toEqual({
      kind: 'restart'
    });
  });

  it('resets the crash burst after a quiet minute and fails closed on unreadable state', () => {
    let now = 1_000_000;
    const policy = new RendererRecoveryPolicy(null, () => now);
    policy.onFailure('crashed');
    policy.onFailure('crashed');
    now += 60_000;
    expect(policy.onFailure('crashed')).toEqual({ kind: 'reload', delayMs: 250 });
    expect(policy.onFailure('launch-failed')).toEqual({ kind: 'stop' });
    for (const value of [null, {}, { lastRestartAt: '123' }, { lastRestartAt: -1 }])
      expect(recoveryTimestamp(value)).toBeNull();
  });

  it('offers specific repair advice without reflecting exception payloads', () => {
    expect(startupDiagnostic('desktop_backend_missing').action).toContain('完整版本');
    expect(startupDiagnostic('desktop_data_root_unwritable').action).toContain('权限');
    expect(startupDiagnostic('desktop_config_mismatch').action).toContain('端口');
    expect(JSON.stringify(startupDiagnostic('secret=/private/key'))).not.toContain('/private/key');
    expect(startupDiagnostic('backend_start_timeout').action).toContain('不要删除');
  });
});

describe('clean renderer exit confirmation', () => {
  afterEach(() => vi.useRealTimers());
  const present = (): RendererExitSnapshot => ({
    currentWindow: true,
    destroyed: false,
    quitting: false,
    navigation: 1,
    loading: false,
    processId: 0
  });

  it('waits past teardown before recovering a surviving window with no renderer', () => {
    vi.useFakeTimers();
    const state = present();
    const confirmed = vi.fn();
    confirmMissingRenderer(() => state, confirmed);
    vi.advanceTimersByTime(RENDERER_EXIT_CONFIRM_MS - 1);
    expect(confirmed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(confirmed).toHaveBeenCalledOnce();
    expect(confirmed.mock.calls[0]![0]()).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(confirmed).toHaveBeenCalledOnce();
  });

  it.each([
    'quitting',
    'destroyed',
    'replaced-window',
    'replacement-pid',
    'navigation',
    'loading',
    'canceled'
  ] as const)('does not recover after %s', (change) => {
    vi.useFakeTimers();
    const state = present();
    const confirmed = vi.fn();
    const cancel = confirmMissingRenderer(() => state, confirmed);
    if (change === 'quitting') state.quitting = true;
    if (change === 'destroyed') state.destroyed = true;
    if (change === 'replaced-window') state.currentWindow = false;
    if (change === 'replacement-pid') state.processId = 42;
    if (change === 'navigation') state.navigation++;
    if (change === 'loading') state.loading = true;
    if (change === 'canceled') cancel();
    vi.advanceTimersByTime(60_000);
    expect(confirmed).not.toHaveBeenCalled();
  });

  it('revalidates late replacement before the existing delayed reload, preserving the live renderer', () => {
    vi.useFakeTimers();
    const state = present();
    const policy = new RendererRecoveryPolicy(0);
    const reload = vi.fn();
    confirmMissingRenderer(
      () => state,
      (stillMissing) => {
        const action = policy.onFailure('renderer-missing');
        expect(action.kind).toBe('reload');
        if (action.kind === 'reload')
          setTimeout(() => {
            if (stillMissing()) reload();
          }, action.delayMs);
      }
    );
    vi.advanceTimersByTime(RENDERER_EXIT_CONFIRM_MS);
    state.processId = 42;
    vi.advanceTimersByTime(1000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('shares the same finite recovery budget instead of turning clean exits into an unlimited loop', () => {
    vi.useFakeTimers();
    const policy = new RendererRecoveryPolicy(0);
    const state = present();
    const actions: string[] = [];
    for (let i = 0; i < 5; i++) {
      confirmMissingRenderer(
        () => state,
        () => actions.push(policy.onFailure('renderer-missing').kind)
      );
      vi.advanceTimersByTime(RENDERER_EXIT_CONFIRM_MS);
    }
    expect(actions).toEqual(['reload', 'reload', 'reload', 'restart', 'ignore']);
    expect(policy.onFailure('clean-exit')).toEqual({ kind: 'ignore' });
  });

  it('does not crash the host when webContents disappears during a property read', () => {
    vi.useFakeTimers();
    const confirmed = vi.fn();
    const snapshot = vi.fn(() => present());
    confirmMissingRenderer(snapshot, confirmed);
    snapshot.mockImplementation(() => {
      throw new Error('Object has been destroyed');
    });
    vi.advanceTimersByTime(RENDERER_EXIT_CONFIRM_MS);
    expect(confirmed).not.toHaveBeenCalled();
    expect(() => confirmMissingRenderer(snapshot, confirmed)).not.toThrow();
  });
});
