// electron-builder 26 invokes this after its signing + notarization step,
// before producing the DMG/ZIP. Missing credentials must never silently pass.
module.exports = async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const { join } = require('node:path');
  const { verifyMacRelease } = await import('./mac-signing.mjs');
  verifyMacRelease(join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`));
};
