import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Brand the unsealed npm runtime metadata without changing its binary, path or signature. */
export function prepareDevDesktopRuntime(binary: string): string {
  if (process.platform !== 'darwin') return binary;
  const bundle = resolve(dirname(binary), '../..');
  const plist = resolve(bundle, 'Contents/Info.plist');
  // npm Electron is linker-signed: its Info.plist is not covered by the signature.
  // Never re-sign it: doing so changes access to the existing macOS keychain item.
  const signature = spawnSync('/usr/bin/codesign', ['-dv', bundle], { encoding: 'utf8' });
  if (
    signature.status !== 0 ||
    !signature.stderr.includes('Info.plist=not bound') ||
    !signature.stderr.includes('Sealed Resources=none')
  ) {
    throw new Error('Desktop development branding requires the unsealed npm Electron runtime');
  }
  for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
    const value = execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', plist], {
      encoding: 'utf8'
    }).trim();
    if (value !== 'KeeCo')
      execFileSync('/usr/bin/plutil', ['-replace', key, '-string', 'KeeCo', plist]);
  }
  for (const key of ['NSCalendarsUsageDescription', 'NSCalendarsFullAccessUsageDescription']) {
    execFileSync('/usr/bin/plutil', [
      '-replace',
      key,
      '-string',
      'KeeCo 读取你选择的日历，用于整理日程和提醒会议。',
      plist
    ]);
  }
  // Dock reads the Launch Services record, which can still contain Electron
  // even when Info.plist already says KeeCo. Refresh only this bundle.
  execFileSync(
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
    ['-f', bundle]
  );
  return binary;
}

/** Compile only trusted workspace sources; no calendar access or permission request at startup. */
export function prepareDevSystemCalendar(root = process.cwd()): void {
  if (process.platform !== 'darwin') return;
  const source = resolve(root, 'apps/desktop/native/system-calendar.swift');
  const plist = resolve(root, 'apps/desktop/native/system-calendar-info.plist');
  const builder = resolve(root, 'scripts/release/build-system-calendar.mjs');
  const output = resolve(root, 'apps/desktop/dist/native/system-calendar');
  const stamp = `${output}.sha256`;
  const digest = createHash('sha256').update(process.arch);
  for (const file of [source, plist, builder]) digest.update(readFileSync(file));
  const expected = digest.digest('hex');
  if (existsSync(output) && existsSync(stamp) && readFileSync(stamp, 'utf8') === expected) return;
  mkdirSync(dirname(output), { recursive: true });
  const pending = `${output}.building`;
  try {
    execFileSync(process.execPath, [builder, pending, process.arch], { stdio: 'inherit' });
    renameSync(pending, output);
    writeFileSync(stamp, expected);
  } finally {
    rmSync(pending, { force: true });
  }
}
