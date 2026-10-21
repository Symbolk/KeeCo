import { execFileSync, spawnSync } from 'node:child_process';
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
  // Dock reads the Launch Services record, which can still contain Electron
  // even when Info.plist already says KeeCo. Refresh only this bundle.
  execFileSync(
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
    ['-f', bundle]
  );
  return binary;
}
