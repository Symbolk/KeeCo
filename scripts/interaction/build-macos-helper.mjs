// Build a branded TCC host while preserving the upstream driver's signature.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, copyFileSync, writeFileSync, chmodSync } from 'node:fs';
import { resolve, join } from 'node:path';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const development = process.argv.includes('--development');
const identity = arg('--signing-identity');
if (!development && !identity)
  throw new Error(
    'Release builds require --signing-identity; --development explicitly selects a local ad-hoc build.'
  );
const driver = resolve(arg('--driver') ?? '.local/drivers/cua/0.34.1/cua-driver');
const expected = '56bc881744bfb956d44386e6f6ccb2f6fc7f5cef47be25cc056e08265cdf4c7d';
if (createHash('sha256').update(readFileSync(driver)).digest('hex') !== expected)
  throw new Error('Pinned driver digest mismatch');
execFileSync('/usr/bin/codesign', ['--verify', '--strict', driver]);
const app = resolve(arg('--output') ?? '.local/KeeComputerUse.app');
const contents = join(app, 'Contents');
mkdirSync(join(contents, 'MacOS'), { recursive: true });
mkdirSync(join(contents, 'Resources'), { recursive: true });
// Reuse the product's canonical mark; generate all macOS icon representations.
const iconset = resolve('.local/KeeComputerUse.iconset');
mkdirSync(iconset, { recursive: true });
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const pixels = String(size * scale);
    execFileSync(
      '/usr/bin/sips',
      [
        '-z',
        pixels,
        pixels,
        resolve('public/logo-mark.png'),
        '--out',
        join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`)
      ],
      { stdio: 'pipe' }
    );
  }
}
execFileSync('/usr/bin/iconutil', [
  '-c',
  'icns',
  iconset,
  '-o',
  join(contents, 'Resources/KeeCo.icns')
]);
copyFileSync(driver, join(contents, 'Resources/cua-driver'));
chmodSync(join(contents, 'Resources/cua-driver'), 0o755);
writeFileSync(
  join(contents, 'Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.keeco.computer-use</string>
<key>CFBundleName</key><string>KeeComputerUse</string>
<key>CFBundleDisplayName</key><string>KeeComputerUse</string>
<key>CFBundleExecutable</key><string>KeeComputerUse</string>
<key>CFBundleIconFile</key><string>KeeCo</string>
<key>NSScreenCaptureUsageDescription</key><string>KeeComputerUse 需要查看屏幕，以便在您授权后执行电脑操作并展示操作画面。</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
<key>CFBundleURLTypes</key><array><dict>
<key>CFBundleURLName</key><string>com.keeco.computer-use.permissions</string>
<key>CFBundleURLSchemes</key><array><string>keeco-computer-use</string></array>
</dict></array>
</dict></plist>`
);
execFileSync(
  '/usr/bin/xcrun',
  [
    'swiftc',
    'native/interaction-helper/macos/KeeComputerUse.swift',
    '-o',
    join(contents, 'MacOS/KeeComputerUse')
  ],
  { stdio: 'inherit' }
);
execFileSync(
  '/usr/bin/codesign',
  [
    '--force',
    '--sign',
    identity ?? '-',
    '--options',
    'runtime',
    ...(development ? [] : ['--timestamp']),
    app
  ],
  { stdio: 'inherit' }
);
execFileSync('/usr/bin/codesign', ['--verify', '--strict', app]);
writeFileSync(
  join(resolve('.local'), 'computer-use-helper-build.json'),
  JSON.stringify(
    {
      app,
      name: 'KeeComputerUse',
      bundleId: 'com.keeco.computer-use',
      driverSha256: expected,
      signing: development ? 'development-ad-hoc' : 'identity-signed',
      notarized: false
    },
    null,
    2
  )
);
console.log(app);
