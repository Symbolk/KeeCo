// Disposable personal-local host for user-assisted official login and real agent tasks.
// No daily database, browser profile, private credentials or cloud data are imported.
import { acceptancePath } from './acceptance-location.mjs';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { userInfo } from 'node:os';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { createServer } from 'node:net';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await realpath(await mkdtemp(join(tmpdir(), 'keeco-agent-login-live-')));
const projectRoot = join(root, 'existing-project');
await mkdir(projectRoot);
await writeFile(join(projectRoot, 'existing.ts'), 'export const existing = true;\n');
const evidence = resolve('.local/external-agent-setup-live');
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = `http://127.0.0.1:${port}`;
const key = randomBytes(32);
const openCodeIndex = process.argv.indexOf('--opencode-executable');
const openCodeExecutable = openCodeIndex >= 0 ? process.argv[openCodeIndex + 1] : undefined;
const nativeProviders = process.argv.includes('--native-providers');
const nativeLaunches = {};
let nativeOverlay;
let openclawSeed;
if (nativeProviders) {
  // Only trusted launcher paths are reused. KeeCo profile/workspace/database stay disposable.
  const daily = parse(await readFile(acceptancePath(undefined, 'config.yaml'), 'utf8'));
  for (const provider of ['deepseek-harness', 'openclaw', 'hermes-agent']) {
    const launch = daily.personal?.externalAgents?.[provider];
    if (launch)
      nativeLaunches[provider] = {
        ...launch,
        home: join(root, provider, 'profile'),
        workspaceRoot: join(root, 'data', 'external-agents', provider, 'workspaces')
      };
  }
}
if (process.argv.includes('--openclaw-resume-fixture')) {
  try {
    const launch = nativeLaunches.openclaw;
    if (!launch?.nativeAcp) throw new Error('openclaw_native_launcher_required');
    const nativeRoot =
      launch.nativeAcp.environment?.OPENCLAW_STATE_DIR ?? join(userInfo().homedir, '.openclaw');
    const originalConfig =
      launch.nativeAcp.environment?.OPENCLAW_CONFIG_PATH ?? join(nativeRoot, 'openclaw.json');
    const configPath = join(dirname(originalConfig), `${basename(root)}-native.json`);
    nativeOverlay = configPath;
    await writeFile(
      configPath,
      JSON.stringify({
        $include: originalConfig,
        plugins: { allow: ['a2a'], deny: ['feishu'] },
        session: { store: join(root, 'native-sessions', 'openclaw-agent.sqlite') },
        agents: {
          defaults: { workspace: projectRoot, skipBootstrap: true },
          entries: { main: { workspace: projectRoot } }
        }
      }),
      { mode: 0o600 }
    );
    await mkdir(join(root, 'native-sessions'));
    launch.nativeAcp.environment = {
      ...launch.nativeAcp.environment,
      OPENCLAW_CONFIG_PATH: configPath,
      OPENCLAW_STATE_DIR: nativeRoot
    };
    const memory = `native-memory-${randomBytes(8).toString('hex')}`;
    const seeded = await (
      await import('./openclaw-native-seed.mjs')
    ).seedOpenClawConversation(launch, projectRoot, memory);
    launch.nativeAcp.readRoots.push(nativeRoot);
    openclawSeed = { ref: seeded.ref, memory };
  } catch (error) {
    if (nativeOverlay) await rm(nativeOverlay, { force: true });
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
if (openCodeIndex >= 0 && !openCodeExecutable?.startsWith('/'))
  throw new Error('absolute_executable_required');
const config = configSchema.parse({
  server: { host: '127.0.0.1', port },
  identity: {
    mode: 'local-default',
    localOrigin: origin,
    cookieName: `keeco_agent_acceptance_${randomBytes(8).toString('hex')}`
  },
  personal: {
    dataRoot: join(root, 'data'),
    ...(nativeProviders ? { externalAgents: nativeLaunches } : {}),
    ...(openCodeExecutable
      ? {
          externalAgents: {
            opencode: {
              executable: openCodeExecutable,
              home: join(root, 'opencode-profile'),
              workspaceRoot: join(root, 'opencode-workspaces'),
              writable: false,
              timeoutMs: 120_000,
              egressHosts: []
            }
          }
        }
      : {})
  },
  artifacts: { directory: join(root, 'attachments') },
  dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
  logging: { level: 'error' }
});
const runtime = await startPersonalLocal(config, {
  hostKey: {
    id: 'isolated-live-agent-vault',
    chooseProjectDirectory: async () => projectRoot,
    state: async () => 'available',
    current: async () => ({ keyId: 'live-agent-test', key }),
    historical: async () => null,
    close: async () => {}
  },
  admissionRuns: true,
  staticRoot: resolve('dist/client')
});
const boot = await fetch(`${origin}/api/v1/auth/local-default`, {
  method: 'POST',
  headers: {
    origin,
    'content-type': 'application/json',
    'x-keeco-local-bootstrap': '1',
    'x-keeco-local-proof': runtime.issueLocalBootstrapProof()
  },
  body: '{}'
});
if (!boot.ok) throw new Error(`isolated_bootstrap_${boot.status}`);
const cookie = boot.headers.get('set-cookie').split(';')[0];
// Child acceptance drivers share this run's cookie through its private temp directory.
await writeFile(join(root, 'host.cookie'), JSON.stringify({ origin, cookie }), {
  mode: 0o600,
  flag: 'wx'
});
const request = async (path, body) => {
  const response = await fetch(`${origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, body: await response.json() };
};
const report = { origin, isolated: true, cleaned: false, realTasks: [], checks: [] };
await writeFile(
  join(evidence, 'host.json'),
  JSON.stringify(
    {
      origin,
      dataRoot: join(root, 'data'),
      projectRoot,
      ...(process.argv.includes('--openclaw-resume-fixture')
        ? { openclawLaunch: nativeLaunches.openclaw, openclawSeed }
        : {})
    },
    null,
    2
  )
);
console.log(`Isolated KeeCo ready: ${origin}/settings?section=external-agents`);
console.log('Native login stays owned by the installed runtime; test data is isolated.');
let closing = false;
const stop = async () => {
  if (closing) return;
  closing = true;
  let credentialsCleared = true;
  // Official logout removes this test profile's credential from its vendor keychain.
  for (const provider of [
    'codex',
    'claude-code',
    'zcode',
    'workbuddy',
    ...(openCodeExecutable ? ['opencode'] : [])
  ]) {
    // Native profiles are not owned by this fixture. Inspect the KeeCo setting
    // without launching another native login probe during shutdown.
    const existing = await request(`/api/v1/external-agents/${provider}/setup`);
    if ((existing.body.data ?? existing.body).authMode === 'local') {
      report.checks.push({ provider, logout: 'native-login-preserved' });
      continue;
    }
    const checked = await request(`/api/v1/external-agents/${provider}/setup/check`, {});
    const state = checked.body.data ?? checked.body;
    if (state.authMode === 'local') {
      report.checks.push({ provider, logout: 'native-login-preserved' });
      continue;
    }
    if (checked.status === 409 || checked.status === 404) {
      report.checks.push({ provider, logout: 'not-installed-or-disabled' });
      continue;
    }
    if (checked.status === 200 && state.authentication === 'signed-out' && !state.hasApiKey) {
      report.checks.push({ provider, logout: 'not-needed-signed-out' });
      continue;
    }
    const result = await request(`/api/v1/external-agents/${provider}/setup/logout`, {});
    report.checks.push({ provider, logoutStatus: result.status });
    if (result.status !== 200) credentialsCleared = false;
  }
  await runtime.close();
  if (!credentialsCleared) {
    // Keep the profile locator for recovery when official logout is unconfirmed.
    report.cleanupFailure = 'official_logout_unconfirmed';
    report.retainedDirectory = root;
    await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
    process.exit(1);
  }
  await rm(root, { recursive: true, force: true });
  if (nativeOverlay) await rm(nativeOverlay, { force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  process.exit(0);
};
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
