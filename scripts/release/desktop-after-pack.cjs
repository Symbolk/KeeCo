// Check the actual packaged resources BEFORE code signing can modify binaries.
const console = require('node:console');
// This catches electron-builder filtering out the independent Node backend's
// node_modules, a failure that a valid staging tree alone cannot detect.
module.exports = async function afterPack(context) {
  const { join } = require('node:path');
  const { buildPackageManifest } = await import('./manifest.mjs');
  const platform = ['mas', 'mas-dev'].includes(context.electronPlatformName)
    ? 'darwin'
    : context.electronPlatformName;
  const resources =
    platform === 'darwin'
      ? join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app/Contents/Resources`
        )
      : join(context.appOutDir, 'resources');
  if (platform === 'darwin') {
    const { readFile } = require('node:fs/promises');
    const entry = context.packager.config.extraResources.find(
      (item) => item.to === 'native/system-calendar'
    );
    if (
      !entry ||
      !(await readFile(entry.from)).equals(
        await readFile(join(resources, 'native/system-calendar'))
      )
    )
      throw new Error('Packaged system calendar helper differs from the compiled helper');
  }
  for (const part of ['backend', 'node']) {
    const source = context.packager.config.extraResources.find((entry) => entry.to === part).from;
    const metadata = {
      platform,
      arch: String(context.arch),
      version: context.packager.appInfo.version
    };
    const expected = await buildPackageManifest(source, metadata);
    const actual = await buildPackageManifest(join(resources, part), metadata);
    if (expected.packageDigest !== actual.packageDigest) {
      throw new Error(
        `Packaged ${part} differs from verified staging (expected ${expected.files.length}, actual ${actual.files.length} files)`
      );
    }
    console.log(`Verified packaged ${part}: ${actual.files.length} files, ${actual.packageDigest}`);
  }
};
