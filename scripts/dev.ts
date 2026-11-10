import { spawn, type ChildProcess } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  realpathSync,
  readdirSync,
  watch,
  type FSWatcher
} from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { configPath, loadConfig } from '@keeco/config';
import { DevelopmentBuildGate } from './dev-build-gate.js';
import { developmentAssetChange } from './dev-asset-change.js';
import { prepareDevDesktopRuntime, prepareDevSystemCalendar } from './dev-desktop-runtime.js';

const filename = configPath(process.argv.slice(2));
const config = await loadConfig(filename);
const desktopLocal = !!config.personal?.dataRoot;
if (desktopLocal && config.database)
  throw new Error('Local desktop development must not configure a cloud database');
if (
  desktopLocal &&
  realpathSync(filename) !== realpathSync(join(config.personal!.dataRoot!, 'config.yaml'))
) {
  throw new Error(
    'Desktop development config must be the data root config.yaml (or a symlink to it)'
  );
}
const electronBinary = desktopLocal
  ? await prepareDevDesktopRuntime(createRequire(import.meta.url)('electron') as string)
  : null;
const children: ChildProcess[] = [];
const assetWatchers: FSWatcher[] = [];
let docsRebuild: ReturnType<typeof setTimeout> | undefined;
let apiKillTimeout: ReturnType<typeof setTimeout> | undefined;
let stopping = false;
const stop = (code: number) => {
  if (stopping) return;
  stopping = true;
  buildGate.dispose();
  clearTimeout(apiKillTimeout);
  clearTimeout(docsRebuild);
  for (const watcher of assetWatchers) watcher.close();
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  const force = setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
  }, 10000);
  force.unref();
};
function runBinary(command: string, args: string[]) {
  const child = spawn(command, args, { stdio: 'inherit' });
  children.push(child);
  child.once('error', () => stop(1));
  child.once('exit', (code) => {
    if (!stopping) stop(code ?? 1);
  });
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
let api: ChildProcess | undefined;
let restartingApi = false;
let apiFailures = 0;
const buildGate = new DevelopmentBuildGate(() => {
  if (stopping || restartingApi) return;
  if (!api) {
    startApi();
    return;
  }
  console.log('[dev] Build complete; restarting API from the current workspace.');
  restartingApi = true;
  const previous = api;
  previous.kill('SIGTERM');
  apiKillTimeout = setTimeout(() => previous.kill('SIGKILL'), 10000);
});
function startApi() {
  if (stopping || !buildGate.canStart) return;
  if (desktopLocal) {
    prepareDevSystemCalendar();
    copyFileSync('apps/desktop/src/preload.cjs', 'apps/desktop/dist/preload.cjs');
  }
  const protectStartup = desktopLocal && process.platform === 'darwin';
  api = desktopLocal
    ? spawn(
        electronBinary!,
        [
          resolve('apps/desktop'),
          `--user-data-dir=${join(config.personal!.dataRoot!, 'desktop-profile')}`,
          '--data-root',
          config.personal!.dataRoot!,
          '--node-binary',
          process.execPath
        ],
        { stdio: ['inherit', protectStartup ? 'pipe' : 'inherit', 'inherit'] }
      )
    : spawn(process.execPath, ['apps/api/dist/index.js', '--config', filename], {
        stdio: 'inherit'
      });
  const child = api;
  let keychainUnavailable = false;
  if (protectStartup && child.stdout) {
    buildGate.holdHostStartup();
    child.stdout.pipe(process.stdout, { end: false });
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      if (api !== child) return;
      if (line === '[desktop-host] host_fatal host_key_unavailable') {
        keychainUnavailable = true;
        console.error('[dev] Keychain unavailable. Restart the development service to retry.');
        return;
      }
      if (
        line === '[desktop-host] backend_ready' ||
        line.startsWith('[desktop-host] host_fatal ')
      ) {
        buildGate.finishHostStartup();
      }
    });
  }
  children.push(child);
  child.once('error', () => stop(1));
  child.once('exit', (code) => {
    children.splice(children.indexOf(child), 1);
    api = undefined;
    if (protectStartup && !keychainUnavailable) buildGate.finishHostStartup(false);
    clearTimeout(apiKillTimeout);
    if (stopping || keychainUnavailable) return;
    if (restartingApi) {
      restartingApi = false;
      // A new compilation may have begun while the old API was shutting down.
      // In that case the next successful completion will start the replacement.
      startApi();
    } else {
      apiFailures += 1;
      console.error(
        `[dev] API exited (${code}); ${apiFailures < 3 ? 'retrying completed build' : 'waiting for the next successful build'}.`
      );
      if (apiFailures < 3) buildGate.requestRestart();
    }
  });
}
// Observe tsc's completed-build boundary, not filesystem writes. Pin the output
// language and disable terminal formatting so the status parser is deterministic.
const compiler = spawn(
  process.execPath,
  [
    'node_modules/typescript/bin/tsc',
    '-b',
    '--watch',
    '--preserveWatchOutput',
    '--pretty',
    'false',
    '--locale',
    'en'
  ],
  { stdio: ['inherit', 'pipe', 'inherit'] }
);
children.push(compiler);
compiler.stdout.pipe(process.stdout);
createInterface({ input: compiler.stdout }).on('line', (line) => {
  if (/Found 0 errors\. Watching for file changes\./.test(line)) apiFailures = 0;
  buildGate.compilerLine(line);
});
compiler.once('error', () => stop(1));
compiler.once('exit', (code) => {
  if (!stopping) stop(code ?? 1);
});
// The compiler cannot see Skills loaded through fs.readFileSync.
// Restart the same workspace API when these runtime instructions change.
const developmentRoot = 'packages/plugins/src/builtin/authoring';
const automationSkills = 'packages/automation/skills';
assetWatchers.push(
  watch(
    automationSkills,
    { recursive: true },
    developmentAssetChange(automationSkills, () => buildGate.requestRestart())
  )
);
if (desktopLocal) {
  for (const path of [
    'apps/desktop/src/preload.cjs',
    'apps/desktop/native',
    'scripts/release/build-system-calendar.mjs'
  ]) {
    assetWatchers.push(
      watch(
        path,
        developmentAssetChange(path, () => buildGate.requestRestart())
      )
    );
  }
}
for (const entry of readdirSync(developmentRoot, { withFileTypes: true })) {
  const skills = join(developmentRoot, entry.name, 'skills');
  if (!entry.isDirectory() || !existsSync(skills)) continue;
  assetWatchers.push(
    watch(
      skills,
      { recursive: true },
      developmentAssetChange(skills, () => buildGate.requestRestart())
    )
  );
}
// Single-port development: when dev.ui is configured the gateway proxies the
// client dev server, so this script owns its lifecycle too. Do not also run
// `npm run dev:client` separately in that mode — the port is already taken.
if (config.dev?.ui) {
  runBinary('npm', ['run', 'dev', '--workspace', '@keeco/client']);
  // Serve the current workspace documentation through the authenticated API.
  // Serialize builds so rapid edits cannot race when writing the static bundle.
  let buildingDocs = false;
  let docsDirty = false;
  const buildDocs = () => {
    if (stopping) return;
    if (buildingDocs) {
      docsDirty = true;
      return;
    }
    buildingDocs = true;
    docsDirty = false;
    const child = spawn('npm', ['run', 'build:docs'], { stdio: 'inherit' });
    children.push(child);
    child.once('error', () => stop(1));
    child.once('exit', (code) => {
      children.splice(children.indexOf(child), 1);
      buildingDocs = false;
      if (code && !stopping) console.error('Documentation build failed; see diagnostics above.');
      if (docsDirty) buildDocs();
    });
  };
  assetWatchers.push(
    watch('src/documentation', { recursive: true }, (_event, filename) => {
      if (
        !filename ||
        filename
          .split(/[\\/]/)
          .some((part) => ['.docusaurus', 'node_modules', 'build'].includes(part))
      )
        return;
      clearTimeout(docsRebuild);
      docsRebuild = setTimeout(buildDocs, 300);
    })
  );
  buildDocs();
}
