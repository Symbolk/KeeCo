import { describe, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';

/**
 * WP07 slice A: the browserUse config section is an explicit operator opt-in
 * with the same fail-closed posture as projects — absent/null disables the
 * provider, and the accepted shape is bounded (loopback-only dev services,
 * bounded TTLs, no arbitrary hosts).
 */

const base = { logging: { level: 'silent' as const } };

describe('browserUse config section', () => {
  it('absent and null both disable the capability', () => {
    expect(configSchema.parse(base).browserUse).toBeNull();
    expect(configSchema.parse({ ...base, browserUse: null }).browserUse).toBeNull();
  });

  it('parses a minimal section with defaults', () => {
    const parsed = configSchema.parse({
      ...base,
      browserUse: { launchRoot: '/var/lib/keeco/browser' }
    }).browserUse;
    expect(parsed).toMatchObject({
      launchRoot: '/var/lib/keeco/browser',
      headless: true,
      viewport: null,
      devServices: [],
      leaseTtlMs: 300_000,
      closeTimeoutMs: 5_000,
      nodeId: 'local',
      authorityDomain: 'keeco-local'
    });
  });

  it('accepts the full shape including loopback dev services', () => {
    const parsed = configSchema.parse({
      ...base,
      browserUse: {
        launchRoot: 'browser-root',
        headless: false,
        viewport: { width: 1280, height: 800 },
        devServices: [{ host: '127.0.0.1', port: 5173, label: 'vite' }],
        leaseTtlMs: 60_000,
        closeTimeoutMs: 10_000,
        nodeId: 'node-a',
        authorityDomain: 'office'
      }
    }).browserUse;
    expect(parsed?.viewport).toEqual({ width: 1280, height: 800 });
    expect(parsed?.devServices).toEqual([{ host: '127.0.0.1', port: 5173, label: 'vite' }]);
  });

  it('rejects non-loopback dev service hosts and out-of-range values', () => {
    expect(() =>
      configSchema.parse({
        ...base,
        browserUse: { launchRoot: 'r', devServices: [{ host: '0.0.0.0', port: 80, label: 'x' }] }
      })
    ).toThrow();
    expect(() =>
      configSchema.parse({ ...base, browserUse: { launchRoot: 'r', leaseTtlMs: 1 } })
    ).toThrow();
    expect(() =>
      configSchema.parse({
        ...base,
        browserUse: { launchRoot: 'r', viewport: { width: 10, height: 800 } }
      })
    ).toThrow();
    expect(() =>
      configSchema.parse({ ...base, browserUse: { launchRoot: 'r', extra: true } })
    ).toThrow();
    expect(() => configSchema.parse({ ...base, browserUse: {} })).toThrow();
  });
});
