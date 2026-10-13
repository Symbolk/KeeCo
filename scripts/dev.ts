import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { configPath, loadConfig } from '@keeco/config';

const filename = configPath(process.argv.slice(2));
const config = await loadConfig(filename);
const children: ChildProcess[] = [];
const assetWatchers: FSWatcher[] = [];
let assetRestart: ReturnType<typeof setTimeout> | undefined;
let docsRebuild: ReturnType<typeof setTimeout> | undefined;
let stopping = false;
const stop = (code: number) => {
  if (stopping) return;
  stopping = true;
  clearTimeout(assetRestart);
  clearTimeout(docsRebuild);
  for (const watcher of assetWatchers) watcher.close();
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  const force = setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
  }, 10000);
  force.unref();
};
function run(file: string, args: string[]) {
  const child = spawn(process.execPath, [file, ...args], { stdio: 'inherit' });
  children.push(child);
  child.once('error', () => stop(1));
  child.once('exit', (code) => {
    if (!stopping) stop(code ?? 1);
  });
}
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
run('node_modules/typescript/bin/tsc', ['-b', '--watch', '--preserveWatchOutput']);
let api: ChildProcess;
let restartingApi = false;
function startApi() {
  api = spawn(
    process.execPath,
    [
      '--watch',
      '--watch-path=apps/api/dist',
      '--watch-path=packages',
      'apps/api/dist/index.js',
      '--config',
      filename
    ],
    {
      stdio: 'inherit'
    }
  );
  const child = api;
  children.push(child);
  child.once('error', () => stop(1));
  child.once('exit', (code) => {
    children.splice(children.indexOf(child), 1);
    if (stopping) return;
    if (restartingApi) {
      restartingApi = false;
      startApi();
    } else stop(code ?? 1);
  });
}
startApi();
// Node's import watcher cannot see Skills loaded through fs.readFileSync.
// Restart the same workspace API when these runtime instructions change.
const developmentRoot = 'packages/development-runtime';
for (const entry of readdirSync(developmentRoot, { withFileTypes: true })) {
  const skills = join(developmentRoot, entry.name, 'skills');
  if (!entry.isDirectory() || !existsSync(skills)) continue;
  assetWatchers.push(
    watch(skills, { recursive: true }, () => {
      clearTimeout(assetRestart);
      assetRestart = setTimeout(() => {
        if (stopping || restartingApi) return;
        restartingApi = true;
        api.kill('SIGTERM');
      }, 300);
    })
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
