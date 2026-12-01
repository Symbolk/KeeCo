const { spawnSync } = require('node:child_process');
const { cpSync, readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const process = require('node:process');

const [work, ...args] = process.argv.slice(2);
const cli = require.resolve('electron-builder/out/cli/cli.js');
const nsis = createRequire(cli)('app-builder-lib/out/targets/nsis/nsisUtil.js');
const templates = join(work, 'nsis-templates');

// Keep electron-builder's generated uninstaller, signing and blockmap pipeline.
cpSync(nsis.nsisTemplatesDir, templates, { recursive: true, errorOnExist: true, force: false });
const patch = join(__dirname, '../../apps/desktop/build/windows-installer.patch');
const result = spawnSync('git', ['apply', '--no-index', '-'], {
  cwd: templates,
  input: readFileSync(patch, 'utf8').replaceAll('\r\n', '\n'),
  stdio: ['pipe', 'inherit', 'inherit']
});
if (result.error || result.status !== 0) {
  throw new Error('Cannot apply the KeeCo Windows installer patch', { cause: result.error });
}
nsis.nsisTemplatesDir = templates;
process.argv = [process.execPath, cli, ...args];
require(cli);
