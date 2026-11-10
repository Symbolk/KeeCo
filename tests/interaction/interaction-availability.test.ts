import { describe, expect, it } from 'vitest';
import {
  aggregateComputerGrant,
  classifyComputerGrant,
  classifyOsAuthorization,
  classifyReachability,
  effectiveComputerGrant,
  type ComputerGrantRow
} from '../../apps/api/src/interaction-availability.js';

const grant = (
  capability: string,
  mode: ComputerGrantRow['mode'],
  enabled = mode === 'allow',
  executorKey = 'builtin:assistant'
): ComputerGrantRow => ({
  capability,
  executorKey,
  enabled,
  mode,
  authorizationScope: enabled && mode === 'allow' ? { contextIds: ['personal'] } : null
});

describe('computer use availability facts', () => {
  it('does not collapse denial, revocation, reachability or OS permission', () => {
    expect(classifyComputerGrant(undefined)).toBe('unset');
    expect(classifyComputerGrant(grant('computer.open', 'deny', false))).toBe('denied');
    expect(classifyComputerGrant(grant('computer.open', 'unset', false))).toBe('revoked');
    expect(classifyReachability({ probeError: 'down', capabilities: null })).toBe('unreachable');
    expect(classifyReachability({ probeError: null, capabilities: { available: false } })).toBe(
      'reachable'
    );
    expect(
      classifyOsAuthorization([
        { permission: 'accessibility', state: 'granted' },
        { permission: 'screen_capture', state: 'denied' }
      ])
    ).toBe('denied');
    expect(
      classifyOsAuthorization([
        { permission: 'accessibility', state: 'granted' },
        { permission: 'screen_capture', state: 'prompt' }
      ])
    ).toBe('pending');
  });

  it('requires every account computer capability, and an agent grant cannot outlive the account grant', () => {
    const rows = [
      grant('computer.open', 'allow'),
      grant('computer.observe', 'allow'),
      grant('computer.act', 'allow'),
      grant('computer.close', 'unset', false)
    ];
    expect(aggregateComputerGrant(rows)).toBe('revoked');
    const denied = [...rows.slice(0, 3), grant('computer.close', 'deny', false)];
    expect(aggregateComputerGrant(denied)).toBe('denied');
    const granted = [
      grant('computer.open', 'allow'),
      grant('computer.observe', 'allow'),
      grant('computer.act', 'allow'),
      grant('computer.close', 'allow')
    ];
    expect(aggregateComputerGrant(granted)).toBe('granted');
    expect(
      effectiveComputerGrant(
        [...granted, grant('computer.act', 'unset', false, 'agent:a:b')],
        'agent:a:b',
        'computer.act'
      )
    ).toBe('revoked');
    const accountDenied = granted.map((row) =>
      row.capability === 'computer.act' ? grant('computer.act', 'deny', false) : row
    );
    expect(effectiveComputerGrant(accountDenied, 'agent:a:b', 'computer.act')).toBe('denied');
  });
});
