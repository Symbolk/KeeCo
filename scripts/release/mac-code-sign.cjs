// Sign executable code, while the enclosing app signature seals static data.
// osx-sign's binary-file heuristic also selects fonts, images and locale data.
const { closeSync, openSync, readSync, realpathSync, statSync } = require('node:fs');
const { Buffer } = require('node:buffer');
const { spawnSync } = require('node:child_process');

function isMachO(path) {
  const fd = openSync(path, 'r');
  const header = Buffer.alloc(4);
  let length;
  try {
    length = readSync(fd, header, 0, 4, 0);
  } finally {
    closeSync(fd);
  }
  if (
    length !== 4 ||
    !new Set([
      0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca
    ]).has(header.readUInt32BE(0))
  )
    return false;
  // Universal Mach-O shares a magic value with Java class files. Verify the
  // complete format using macOS's file utility; do not trust a file extension.
  const result = spawnSync('/usr/bin/file', ['-b', path], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('Cannot classify a Mac signing candidate.');
  return result.stdout.startsWith('Mach-O ');
}

function createSigningFilter(originalIgnore) {
  const signedPaths = new Set();
  return (path) => {
    if (originalIgnore?.(path)) return true;
    const canonical = realpathSync(path);
    if (signedPaths.has(canonical)) return true;
    const stat = statSync(canonical);
    if (!stat.isDirectory() && (!stat.isFile() || !isMachO(canonical))) return true;
    signedPaths.add(canonical);
    return false;
  };
}

module.exports = async function signMacCode(options) {
  const { signAsync } = require('@electron/osx-sign');
  await signAsync({ ...options, ignore: createSigningFilter(options.ignore) });
};
module.exports.createSigningFilter = createSigningFilter;
