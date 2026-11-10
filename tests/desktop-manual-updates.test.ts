import { describe, expect, it, vi } from 'vitest';
import { selectManualRelease as select } from '../apps/desktop/src/manual-update.js';
import { DesktopUpdateController } from '../apps/desktop/src/update-controller.js';

const publisher = {
  origin: 'https://publisher.invalid',
  channel: 'beta' as const,
  mobilePlatforms: []
};
const selectManualRelease = (catalog: unknown, version: string, platform: string, arch: string) =>
  select(catalog, version, platform, arch, publisher);

const entry = (version = '0.1.0-beta.5', arch = 'arm64') => ({
  platform: 'darwin',
  arch,
  version,
  url: `${publisher.origin}/downloads/desktop/v${version}/KeeCo-${version}-mac-${arch}.dmg`,
  sha256: 'a'.repeat(64),
  bytes: 4096
});
const catalog = (...downloads: unknown[]) => ({ schemaVersion: 1, downloads });

describe('manual installer updates without a signed auto-install channel', () => {
  it('selects only a newer compatible version, with numeric prerelease ordering', () => {
    expect(selectManualRelease(catalog(entry()), '0.1.0-beta.4', 'darwin', 'arm64')?.version).toBe(
      '0.1.0-beta.5'
    );
    expect(selectManualRelease(catalog(entry()), '0.1.0-beta.5', 'darwin', 'arm64')).toBeNull();
    expect(selectManualRelease(catalog(entry()), '0.1.0-beta.10', 'darwin', 'arm64')).toBeNull();
    expect(
      selectManualRelease(catalog(entry('0.1.0-beta.10')), '0.1.0-beta.9', 'darwin', 'arm64')
    ).not.toBeNull();
    expect(selectManualRelease(catalog(entry()), '0.0.9', 'darwin', 'arm64')).toBeNull();
    expect(selectManualRelease(catalog(entry()), '0.1.0-beta.4', 'win32', 'x64')).toBeNull();
  });
  it('rejects malformed catalogs, duplicate targets and redirected/foreign installer paths', () => {
    for (const value of [
      null,
      catalog(null),
      catalog(entry(), entry()),
      catalog({ ...entry(), version: '../escape' }),
      catalog({ ...entry(), url: 'https://evil.test/KeeCo.dmg' }),
      catalog({ ...entry(), url: entry().url + '?redirect=evil' }),
      catalog({ ...entry(), url: entry().url.replace('mac-arm64', 'mac-x64') })
    ])
      expect(() => selectManualRelease(value, '0.1.0-beta.4', 'darwin', 'arm64')).toThrow();
  });
  it('checks at startup, opens the selected installer only on click and never auto-installs', async () => {
    vi.useFakeTimers();
    const selected = entry();
    const check = vi.fn(async () => selected);
    const open = vi.fn(async () => undefined);
    const prepare = vi.fn();
    const controller = new DesktopUpdateController(
      '0.1.0-beta.4',
      null,
      vi.fn(),
      prepare,
      vi.fn(),
      null,
      { check, open }
    );
    try {
      controller.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(controller.snapshot()).toMatchObject({
        phase: 'available',
        mode: 'manual',
        version: selected.version
      });
      expect(open).not.toHaveBeenCalled();
      await controller.install();
      expect(prepare).not.toHaveBeenCalled();
      await controller.download();
      expect(open).toHaveBeenCalledExactlyOnceWith(selected.url);
      expect(controller.snapshot().phase).toBe('available');
      await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
      expect(check).toHaveBeenCalledTimes(2);
      controller.stop();
      await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
      expect(check).toHaveBeenCalledTimes(2);
    } finally {
      controller.stop();
      vi.useRealTimers();
    }
  });
  it('recovers network and browser-open failures without exposing internal errors', async () => {
    const check = vi.fn().mockRejectedValueOnce(new Error('private')).mockResolvedValue(entry());
    const open = vi.fn().mockRejectedValueOnce(new Error('private')).mockResolvedValue(undefined);
    const controller = new DesktopUpdateController(
      '0.1.0-beta.4',
      null,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      null,
      { check, open }
    );
    await controller.check();
    expect(controller.snapshot()).toMatchObject({
      phase: 'error',
      retry: 'check',
      error: 'update_check_failed'
    });
    await controller.check();
    await controller.download();
    expect(controller.snapshot()).toMatchObject({
      phase: 'error',
      retry: 'download',
      error: 'update_download_failed'
    });
    await controller.download();
    expect(controller.snapshot().phase).toBe('available');
  });
});
