import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { matchesGlob, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pluginTestOwners from './plugin-test-owners.json' with { type: 'json' };

// Tests outside their owner's package are explicit until their migration lands.
// Host integration tests can exercise an installed plugin and remain system tests.
export const productTestPaths = Object.values(pluginTestOwners).flat();
const exactTests = new Set(productTestPaths.filter((path) => !path.includes('*')));
const testGlobs = productTestPaths.filter((path) => path.includes('*'));

// These implementations are also called directly by the API, desktop or mobile host.
const sharedHostRoots = [
  'permissions/',
  'sessions/service/',
  'agents/platform/',
  'credentials/service/',
  'enterprise-link/flow/'
];
export function isPluginPath(path) {
  if (exactTests.has(path) || testGlobs.some((glob) => matchesGlob(path, glob))) return true;
  if (!path.startsWith('packages/plugins/')) return false;
  // Shared build inputs and the permissions used by the host still require system CI.
  if (/(?:^|\/)(?:package(?:-lock)?\.json|tsconfig(?:\.[^/]+)?\.json)$/.test(path)) return false;
  const modulePath = /^packages\/plugins\/src\/(?:builtin|modules)\/(.+)$/.exec(path)?.[1];
  if (modulePath && sharedHostRoots.some((prefix) => modulePath.startsWith(prefix))) return false;
  return /^packages\/plugins\/(?:src\/(?:builtin|modules)\/[^/]+\/|bundles\/[^/]+\/|applications\/[^/]+\/|documentation\/)/.test(
    path
  );
}

export function classifyPaths(paths) {
  const sources = paths.filter((path) => path !== 'release-manifest.json');
  return sources.length > 0 && sources.every(isPluginPath) ? 'plugins' : 'system';
}

export function changedScope(eventName, event, cwd = process.cwd()) {
  const base = {
    pull_request: event.pull_request?.base?.sha,
    push: event.before,
    merge_group: event.merge_group?.base_sha
  }[eventName];
  if (!/^[a-f0-9]{40}$/.test(base ?? '') || /^0+$/.test(base)) return 'system';
  // A shallow checkout may lack an old push base. Missing history must run the system gate.
  try {
    const diff = execFileSync(
      'git',
      ['diff', '--no-renames', '--name-only', '-z', base, 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );
    return classifyPaths(diff.split('\0').filter(Boolean));
  } catch {
    console.warn('Changed paths unavailable. Selecting system verification.');
    return 'system';
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const scope = changedScope(
    process.env.GITHUB_EVENT_NAME,
    JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  );
  console.log(`Verification scope: ${scope}`);
  appendFileSync(process.env.GITHUB_OUTPUT, `scope=${scope}\n`);
}
