import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { userInfo } from 'node:os';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { nativeDesktopProfile, spawnProtocolProcess } from '@keeco/agent-runtime';
import { record } from './desktop-rpc.js';
import type { DesktopHostInput } from './desktop-host.js';
import type { DesktopProtocol } from './desktop-protocols.js';
import { workspaceMcp } from './workspace-mcp.js';
import { openClawResourcePlugin } from './openclaw-resource-plugin.js';

const execute = promisify(execFile);
/** A2A talks to an owned, OS-confined Gateway, never the user's existing process. */
export async function createOpenClawHost(input: DesktopHostInput, diagnostics?: { output(chunk: Buffer): void }) {
  if (!input.nativeAcp || !input.fileIO || input.nativeSessionRef)
    throw new Error('external_agent_openclaw_native_contract');
  const version = JSON.parse(await readFile(join(input.resourceRoot, 'package.json'), 'utf8')).version;
  if (version !== '2026.10.5') throw new Error('external_agent_openclaw_version_unverified');
  const env = { HOME: userInfo().homedir, PATH: process.env.PATH, ...input.nativeAcp.environment };
  // Public native metadata only: no config dump or credential parsing.
  const listed = await execute(input.executable, [input.entrypoint, 'agents', 'list', '--json'], { env, timeout: 30_000, maxBuffer: 1024 * 1024 });
  const agents = JSON.parse(listed.stdout);
  if (!Array.isArray(agents)) throw new Error('external_agent_openclaw_catalog_invalid');
  const selected = agents.find((item) => item.isDefault === true) ?? agents[0];
  if (!selected || !/^[a-zA-Z0-9_-]+$/.test(selected.id) || typeof selected.agentDir !== 'string' || !selected.agentDir.startsWith('/'))
    throw new Error('external_agent_openclaw_agent_required');
  const nativeRoot = env.OPENCLAW_STATE_DIR ?? join(userInfo().homedir, '.openclaw');
  const originalConfig = env.OPENCLAW_CONFIG_PATH ?? join(nativeRoot, 'openclaw.json');
  const overlay = join(dirname(originalConfig), `keeco-run-${input.scope.connectionId}.json`);
  const state = join(input.home, 'gateway-state');
  const plugin = join(input.home, 'workspace-plugin');
  await mkdir(state, { recursive: true, mode: 0o700 });
  await mkdir(plugin, { recursive: true, mode: 0o700 });
  const mcp = await workspaceMcp(input.fileIO, input.signal);
  let owner: ReturnType<typeof spawnProtocolProcess> | undefined;
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    try { if (owner && !(await owner.close()).released) throw new Error('external_agent_cleanup_unconfirmed'); }
    finally { await mcp.close(); await rm(overlay, { force: true }); }
  })();
  try {
    const socket = createServer();
    await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
    const address = socket.address();
    if (!address || typeof address === 'string') throw new Error('external_agent_gateway_port');
    const port = address.port;
    await new Promise<void>((resolve) => socket.close(() => resolve()));
    const origin = `http://127.0.0.1:${port}`;
    const token = randomBytes(32).toString('base64url');
    // Disable other installed plugins in this owned Gateway. Metadata manifests
    // are public adapter inputs, never native credentials or private session DBs.
    const deny = new Set<string>();
    const inventory = JSON.parse((await execute(input.executable, [input.entrypoint, 'plugins', 'list', '--json'], { env, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 })).stdout);
    if (!Array.isArray(inventory.plugins)) throw new Error('external_agent_openclaw_plugins_invalid');
    for (const meta of inventory.plugins) {
      if (typeof meta.id !== 'string') throw new Error('external_agent_openclaw_plugins_invalid');
      if (!['a2a', 'keeco-workspace'].includes(meta.id)) deny.add(meta.id);
    }
    await writeFile(join(plugin, 'openclaw.plugin.json'), JSON.stringify({ id: 'keeco-workspace', activation: { onStartup: true }, contracts: { tools: ['keeco_read_file', 'keeco_write_file'] }, configSchema: { type: 'object', properties: { url: { type: 'string' }, token: { type: 'string' } }, required: ['url', 'token'], additionalProperties: false } }), { mode: 0o600 });
    await writeFile(join(plugin, 'package.json'), JSON.stringify({ name: 'keeco-workspace', version: '1.0.0', type: 'module', openclaw: { extensions: ['./index.mjs'] } }), { mode: 0o600 });
    await writeFile(join(plugin, 'index.mjs'), openClawResourcePlugin, { mode: 0o600 });
    await writeFile(overlay, JSON.stringify({
      $include: originalConfig,
      gateway: { mode: 'local', port, bind: 'loopback', auth: { mode: 'token', token }, controlUi: { enabled: false }, reload: { mode: 'off' } },
      agents: { defaults: { workspace: input.cwd, skipBootstrap: true }, entries: { [selected.id]: { workspace: input.cwd, agentDir: selected.agentDir } } },
      plugins: { enabled: true, allow: ['a2a', 'keeco-workspace'], deny: [...deny], load: { paths: [plugin] }, entries: { a2a: { enabled: true }, 'keeco-workspace': { enabled: true, config: { url: mcp.url, token: mcp.secret } } } },
      channels: { a2a: { enabled: true, advertisedUrl: origin, exposeAgents: [selected.id], peers: { keeco: { token } } } },
      tools: { profile: 'full', allow: ['keeco_read_file', 'keeco_write_file'] },
      cron: { enabled: false }, hooks: { enabled: false }
    }), { flag: 'wx', mode: 0o600 });
    const sandbox = await nativeDesktopProfile({ directory: input.home, project: input.cwd, executable: input.executable, runtimeExecutable: input.executable,
      readRoots: [...input.nativeAcp.readRoots, nativeRoot, dirname(originalConfig)], stateRoots: [selected.agentDir], socketRoot: input.home, allowRuntimeChildren: true });
    owner = spawnProtocolProcess({ command: sandbox.command, args: [...sandbox.args, input.entrypoint, 'gateway', 'run'], cwd: input.cwd,
      env: { ...env, OPENCLAW_CONFIG_PATH: overlay, OPENCLAW_STATE_DIR: state, TMPDIR: input.home, OPENCLAW_GATEWAY_LOCK_DIR: input.home }
    });
    if (diagnostics) {
      owner.child.stdout.on('data', diagnostics.output);
      owner.child.stderr.on('data', diagnostics.output);
    } else { owner.child.stdout.resume(); owner.child.stderr.resume(); }
    const aborted = new AbortController();
    owner.child.once('error', () => aborted.abort()); owner.child.once('exit', () => aborted.abort());
    const signal = AbortSignal.any([input.signal, aborted.signal]);
    let ready = false;
    for (let i = 0; i < 120; i++) {
      signal.throwIfAborted();
      try {
        const response = await fetch(`${origin}/.well-known/agent-card.json`, { signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]), redirect: 'error' });
        const card = record(await response.json());
        if (response.ok && Array.isArray(card.skills) && card.skills.some((skill) => record(skill).id === selected.id)) { ready = true; break; }
      } catch { /* Owned gateway is still starting. */ }
      await delay(500, undefined, { signal });
    }
    if (!ready) throw new Error('external_agent_gateway_not_ready');
    const listener = await execute('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'], { timeout: 3000 });
    const pids = [...new Set(listener.stdout.split('\n').filter((line) => /^p\d+$/.test(line)).map((line) => line.slice(1)))];
    if (!pids.length) throw new Error('external_agent_gateway_owner_unconfirmed');
    for (const pid of pids) {
      const group = await execute('/bin/ps', ['-p', pid, '-o', 'pgid='], { timeout: 3000 });
      if (Number(group.stdout.trim()) !== owner.child.pid) throw new Error('external_agent_gateway_owner_unconfirmed');
    }
    let sequence = 0, taskId = '', contextId = '';
    const request = async (method: string, params: Record<string, unknown>) => {
      const id = ++sequence;
      const response = await fetch(`${origin}/a2a/v1`, { method: 'POST', redirect: 'error', signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
      if (!response.ok) throw new Error('external_agent_a2a_request_failed');
      const body = await response.text();
      if (Buffer.byteLength(body) > 2 * 1024 * 1024) throw new Error('external_agent_message_limit');
      const reply = record(JSON.parse(body));
      if (reply.id !== id || reply.jsonrpc !== '2.0' || reply.error) throw new Error('external_agent_a2a_protocol_failed');
      return record(reply.result);
    };
    const protocol: DesktopProtocol = {
      prepare: async () => null,
      async execute(prompt, messageId, dispatched) {
        let task = record((await request('SendMessage', { message: { messageId, role: 'ROLE_USER', parts: [{ text: prompt }] }, configuration: { returnImmediately: true } })).task);
        if (typeof task.id !== 'string' || typeof task.contextId !== 'string') throw new Error('external_agent_a2a_task_required');
        taskId = task.id; contextId = task.contextId;
        await dispatched(taskId, contextId);
        for (;;) {
          const status = record(task.status).state;
          if (['TASK_STATE_COMPLETED', 'TASK_STATE_FAILED', 'TASK_STATE_REJECTED', 'TASK_STATE_CANCELED'].includes(String(status))) {
            const output = (Array.isArray(task.artifacts) ? task.artifacts : []).flatMap((artifact) => Array.isArray(record(artifact).parts) ? (record(artifact).parts as unknown[]).map((part) => typeof record(part).text === 'string' ? record(part).text : '') : []).join('\n');
            return { state: status === 'TASK_STATE_COMPLETED' ? 'completed' : status === 'TASK_STATE_CANCELED' ? 'interrupted' : 'failed', output };
          }
          await delay(250, undefined, { signal });
          task = await request('GetTask', { id: taskId });
          if (task.id !== taskId || task.contextId !== contextId) throw new Error('external_agent_a2a_task_mismatch');
        }
      },
      async cancel() { await close(); return true; }
    };
    return { protocol, verify: async () => { signal.throwIfAborted(); }, close };
  } catch (error) { await close(); throw error; }
}
