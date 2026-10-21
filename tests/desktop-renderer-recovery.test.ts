import { describe, expect, it } from 'vitest';
import {
  RendererRecoveryPolicy,
  recoveryTimestamp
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
