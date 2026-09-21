import { spawn, type ChildProcess } from 'node:child_process';
import { configPath, loadConfig } from '@keeco/config';

const filename = configPath(process.argv.slice(2));
const config = await loadConfig(filename);
const children: ChildProcess[] = [];
let stopping = false;
const stop = (code: number) => {
  if (stopping) return;
  stopping = true;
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
const api = spawn(process.execPath, ['--watch', 'apps/api/dist/index.js', '--config', filename], {
  stdio: 'inherit'
});
children.push(api);
api.once('error', () => stop(1));
api.once('exit', (code) => {
  if (!stopping) stop(code ?? 1);
});
// Single-port development: when dev.ui is configured the gateway proxies the
// client dev server, so this script owns its lifecycle too. Do not also run
// `npm run dev:client` separately in that mode — the port is already taken.
if (config.dev?.ui) {
  runBinary('npm', ['run', 'dev', '--workspace', '@keeco/client']);
}
