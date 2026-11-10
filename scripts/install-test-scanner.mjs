import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, closeSync, openSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_PINS } from '../packages/app-store/src/external-scan-policy.ts';

const directory = fileURLToPath(new URL('../.local/app-store-scanner/', import.meta.url));
const tools = join(directory, 'tools');
const gitleaks = {
  url: 'https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_darwin_arm64.tar.gz',
  sha256: 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5'
};
const semgrep = {
  url: 'https://files.pythonhosted.org/packages/18/03/537cec5ec8c5c75b10f6a7978a624f605dddfd28232687378212098ae924/semgrep-1.183.0-cp310.cp311.cp312.cp313.cp314.py310.py311.py312.py313.py314-none-macosx_11_0_arm64.whl',
  sha256: 'fa13eb666ea84cb9d11cea244cb106fefde57ffe51e251a0f91c7de1c4da0944'
};

async function verifyFile(path, expected) {
  if (!(await lstat(path)).isFile()) throw new Error(`Expected a regular file: ${path}`);
  const digest = createHash('sha256');
  for await (const bytes of createReadStream(path)) digest.update(bytes);
  if (digest.digest('hex') !== expected) throw new Error(`SHA-256 mismatch: ${path}`);
}

async function verifyTools(root) {
  for (const dir of [root, join(root, 'libs')]) {
    if (!(await lstat(dir)).isDirectory()) throw new Error(`Expected a directory: ${dir}`);
  }
  for (const [name, digest] of Object.entries(ENGINE_PINS)) {
    await verifyFile(join(root, name), digest);
  }
}

async function download(release, path) {
  execFileSync(
    'curl',
    [
      '--fail',
      '--location',
      '--retry',
      '3',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--silent',
      '--show-error',
      '--output',
      path,
      release.url
    ],
    { stdio: 'inherit' }
  );
  await verifyFile(path, release.sha256);
}

async function install() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    throw new Error('The pinned external-content scanner requires macOS on Apple silicon.');
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const existing = await lstat(tools).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) {
    await verifyTools(tools);
    console.log('Verified the installed scanner engines and libraries.');
    return;
  }
  const staging = await mkdtemp(join(directory, 'install-'));
  try {
    const archive = join(staging, 'gitleaks.tar.gz');
    const wheel = join(staging, 'semgrep.whl');
    await download(gitleaks, archive);
    await download(semgrep, wheel);
    const output = join(staging, 'tools');
    await mkdir(join(output, 'libs'), { recursive: true });
    for (const name of Object.keys(ENGINE_PINS)) {
      const file = join(output, name);
      const fd = openSync(file, 'wx', 0o600);
      try {
        const member = `semgrep-1.183.0.data/purelib/semgrep/bin/${name}`;
        if (name === 'gitleaks')
          execFileSync('tar', ['-xOzf', archive, name], { stdio: ['ignore', fd, 'inherit'] });
        else execFileSync('unzip', ['-p', wheel, member], { stdio: ['ignore', fd, 'inherit'] });
      } finally {
        closeSync(fd);
      }
      await chmod(file, dirname(name) === '.' ? 0o500 : 0o400);
    }
    await verifyTools(output);
    try {
      await rename(output, tools);
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      await verifyTools(tools);
    }
    console.log('Installed verified Gitleaks 8.30.1 and Semgrep Core 1.183.0.');
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

await install();
