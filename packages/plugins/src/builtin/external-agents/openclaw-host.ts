import { EXTERNAL_MODEL_ALIAS } from './model-relay.js';
import { meetsMinimumVersion } from './compatibility.js';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { userInfo } from 'node:os';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { nativeDesktopProfile, spawnProtocolProcess } from '@keeco/agent-runtime';
import { record, DesktopResourceDenied } from './desktop-rpc.js';
import type { DesktopHostInput } from './desktop-host.js';
import type { DesktopProtocol } from './desktop-protocols.js';
import { workspaceMcp } from './workspace-mcp.js';
import { openClawResourcePlugin } from './openclaw-resource-plugin.js';
import { openClawCatalog } from './openclaw-library.js';

const execute = promisify(execFile);
export function openClawOutcomeConfirmed(value: unknown, agentId: string, contextId: string) {
  const outcome = record(value);
  return (
    outcome.sessionKey === `agent:${agentId}:a2a:default:direct:keeco:${contextId}` &&
    typeof outcome.runId === 'string' &&
    outcome.runId.length > 0 &&
    outcome.success === true
  );
}
export function openClawResumeOutcomeConfirmed(
  value: unknown,
  sessionKey: string,
  result: unknown,
  sessionId: string
) {
  const outcome = record(value);
  const meta = record(record(record(result).meta).agentMeta);
  return (
    meta.sessionId === sessionId &&
    typeof outcome.runId === 'string' &&
    outcome.runId.length > 0 &&
    outcome.success === true &&
    outcome.sessionKey === sessionKey
  );
}
/** Owned, confined native processes: A2A for new tasks, explicit CLI for continuation. */
export async function createOpenClawHost(
  input: DesktopHostInput,
  diagnostics?: { output(chunk: Buffer): void }
) {
  if (!input.nativeAcp || !input.fileIO) throw new Error('external_agent_openclaw_native_contract');
  const version = JSON.parse(
    await readFile(join(input.resourceRoot, 'package.json'), 'utf8')
  ).version;
  if (!meetsMinimumVersion(version, '2026.10.5'))
    throw new Error('external_agent_openclaw_version_unverified');
  const env = { HOME: userInfo().homedir, PATH: process.env.PATH, ...input.nativeAcp.environment };
  // Public native metadata only: no config dump or credential parsing.
  const listed = await execute(input.executable, [input.entrypoint, 'agents', 'list', '--json'], {
    env,
    timeout: 30_000,
    maxBuffer: 1024 * 1024
  });
  const agents = JSON.parse(listed.stdout);
  if (!Array.isArray(agents)) throw new Error('external_agent_openclaw_catalog_invalid');
  const selected = input.nativeSessionRef
    ? agents.find((item) => input.nativeSessionRef!.startsWith(`agent:${item.id}:`))
    : (agents.find((item) => item.isDefault === true) ?? agents[0]);
  if (
    !selected ||
    !/^[a-zA-Z0-9_-]+$/.test(selected.id) ||
    typeof selected.agentDir !== 'string' ||
    !selected.agentDir.startsWith('/')
  )
    throw new Error('external_agent_openclaw_agent_required');
  let nativeSessionId: string | undefined;
  let sessionStore: string | undefined;
  if (input.nativeSessionRef) {
    const inventory = JSON.parse(
      (
        await execute(
          input.executable,
          [input.entrypoint, 'sessions', '--all-agents', '--json', '--limit', '500'],
          { env, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }
        )
      ).stdout
    );
    const source = openClawCatalog(agents, inventory).sessions.find(
      (row) => row.externalRef === input.nativeSessionRef
    );
    const row = inventory.sessions.find(
      (row: Record<string, unknown>) => row.key === input.nativeSessionRef
    );
    const store = inventory.stores?.find(
      (row: Record<string, unknown>) => row.agentId === selected.id
    );
    if (
      !source ||
      source.projectPath !== input.cwd ||
      typeof row?.sessionId !== 'string' ||
      typeof store?.path !== 'string' ||
      !store.path.startsWith('/')
    )
      throw new Error('native_session_project_changed');
    nativeSessionId = row.sessionId;
    sessionStore = store.path;
  }
  const nativeRoot = env.OPENCLAW_STATE_DIR ?? join(userInfo().homedir, '.openclaw');
  const originalConfig = env.OPENCLAW_CONFIG_PATH ?? join(nativeRoot, 'openclaw.json');
  const overlay = join(dirname(originalConfig), `keeco-run-${input.scope.connectionId}.json`);
  // SQLite admission/ownership belongs to the native state root. Repointing an
  // existing database into a fresh root makes the Gateway correctly hide it.
  const state = input.nativeSessionRef ? nativeRoot : join(input.home, 'gateway-state');
  const plugin = join(input.home, 'workspace-plugin');
  // KeeCo credentials and generated model registries belong only to this run.
  const agentDir = input.modelRelay ? join(input.home, 'model-agent') : selected.agentDir;
  const outcomePath = join(input.home, 'native-outcome.json');
  await mkdir(state, { recursive: true, mode: 0o700 });
  await mkdir(plugin, { recursive: true, mode: 0o700 });
  if (input.modelRelay) await mkdir(agentDir, { recursive: true, mode: 0o700 });
  const files = input.fileIO;
  const mcp = await workspaceMcp(
    {
      read: (...args) => files.read(...args),
      write: async (...args) => {
        if (!input.writable) throw new DesktopResourceDenied();
        await files.write(...args);
      }
    },
    input.signal
  );
  let owner: ReturnType<typeof spawnProtocolProcess> | undefined;
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      try {
        if (owner && !(await owner.close()).released)
          throw new Error('external_agent_cleanup_unconfirmed');
      } finally {
        await mcp.close();
        await rm(overlay, { force: true });
      }
    })());
  try {
    const socket = createServer();
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.listen(0, '127.0.0.1', resolve);
    });
    const address = socket.address();
    if (!address || typeof address === 'string') throw new Error('external_agent_gateway_port');
    const port = address.port;
    await new Promise<void>((resolve) => socket.close(() => resolve()));
    const origin = `http://127.0.0.1:${port}`;
    const token = randomBytes(32).toString('base64url');
    // Disable other installed plugins in this owned Gateway. Metadata manifests
    // are public adapter inputs, never native credentials or private session DBs.
    const deny = new Set<string>();
    const inventory = JSON.parse(
      (
        await execute(input.executable, [input.entrypoint, 'plugins', 'list', '--json'], {
          env,
          timeout: 30_000,
          maxBuffer: 4 * 1024 * 1024
        })
      ).stdout
    );
    if (!Array.isArray(inventory.plugins))
      throw new Error('external_agent_openclaw_plugins_invalid');
    for (const meta of inventory.plugins) {
      if (typeof meta.id !== 'string') throw new Error('external_agent_openclaw_plugins_invalid');
      if (!['a2a', 'keeco-workspace'].includes(meta.id)) deny.add(meta.id);
    }
    await writeFile(
      join(plugin, 'openclaw.plugin.json'),
      JSON.stringify({
        id: 'keeco-workspace',
        activation: { onStartup: true },
        contracts: { tools: ['keeco_read_file', 'keeco_write_file'] },
        configSchema: {
          type: 'object',
          properties: {
            url: { type: 'string' },
            token: { type: 'string' },
            outcomePath: { type: 'string' }
          },
          required: ['url', 'token', 'outcomePath'],
          additionalProperties: false
        }
      }),
      { mode: 0o600 }
    );
    await writeFile(
      join(plugin, 'package.json'),
      JSON.stringify({
        name: 'keeco-workspace',
        version: '1.0.0',
        type: 'module',
        openclaw: { extensions: ['./index.mjs'] }
      }),
      { mode: 0o600 }
    );
    await writeFile(join(plugin, 'index.mjs'), openClawResourcePlugin, { mode: 0o600 });
    await writeFile(
      overlay,
      JSON.stringify({
        $include: originalConfig,
        ...(sessionStore ? { session: { store: sessionStore } } : {}),
        ...(input.modelRelay
          ? {
              models: {
                providers: {
                  keeco: {
                    baseUrl: `${input.modelRelay.url}/v1`,
                    apiKey: input.modelRelay.token,
                    api:
                      input.modelRelay.access.protocol === 'anthropic.messages'
                        ? 'anthropic-messages'
                        : 'openai-completions',
                    models: [
                      {
                        id: EXTERNAL_MODEL_ALIAS,
                        name: 'KeeCo',
                        contextWindow: input.modelRelay.access.contextLength,
                        maxTokens: input.modelRelay.access.maxOutputTokens,
                        input: ['text']
                      }
                    ]
                  }
                }
              }
            }
          : {}),
        gateway: {
          mode: 'local',
          port,
          bind: 'loopback',
          auth: { mode: 'token', token },
          controlUi: { enabled: false },
          reload: { mode: 'off' }
        },
        agents: {
          defaults: {
            workspace: input.cwd,
            skipBootstrap: true,
            ...(input.modelRelay
              ? {
                  model: { primary: `keeco/${EXTERNAL_MODEL_ALIAS}`, fallbacks: [] },
                  models: { [`keeco/${EXTERNAL_MODEL_ALIAS}`]: {} }
                }
              : {})
          },
          entries: {
            [selected.id]: {
              workspace: input.cwd,
              agentDir,
              ...(input.modelRelay
                ? { model: { primary: `keeco/${EXTERNAL_MODEL_ALIAS}`, fallbacks: [] } }
                : {})
            }
          }
        },
        plugins: {
          enabled: true,
          allow: ['a2a', 'keeco-workspace'],
          deny: [...deny],
          load: { paths: [plugin] },
          entries: {
            a2a: { enabled: true },
            'keeco-workspace': {
              enabled: true,
              hooks: { allowConversationAccess: true, allowPromptInjection: false },
              config: { url: mcp.url, token: mcp.secret, outcomePath }
            }
          }
        },
        channels: {
          a2a: {
            enabled: true,
            advertisedUrl: origin,
            exposeAgents: [selected.id],
            peers: { keeco: { token } }
          }
        },
        tools: {
          profile: 'full',
          // Expose the two brokered schemas directly. Discovery/code wrappers
          // would otherwise be blocked by our exact tool permission boundary.
          toolSearch: false,
          codeMode: { enabled: false },
          allow: ['keeco_read_file', 'keeco_write_file']
        },
        cron: { enabled: false },
        hooks: { enabled: false }
      }),
      { flag: 'wx', mode: 0o600 }
    );
    const sandbox = await nativeDesktopProfile({
      directory: input.home,
      project: input.cwd,
      executable: input.executable,
      runtimeExecutable: input.executable,
      readRoots: [...input.nativeAcp.readRoots, nativeRoot, dirname(originalConfig)],
      stateRoots: [
        ...(input.modelRelay ? [] : [selected.agentDir]),
        ...(state === nativeRoot ? [nativeRoot] : []),
        ...(sessionStore ? [dirname(sessionStore)] : [])
      ],
      socketRoot: input.home,
      allowRuntimeChildren: true,
      ...(input.modelRelay
        ? { outboundPorts: [input.modelRelay.port, Number(new URL(mcp.url).port)] }
        : {})
    });
    if (input.nativeSessionRef && nativeSessionId) {
      const ref = input.nativeSessionRef;
      const expectedId = nativeSessionId;
      const protocol: DesktopProtocol = {
        prepare: async () => ref,
        async execute(prompt, messageId, dispatched) {
          input.signal.throwIfAborted();
          const messagePath = join(input.home, 'native-message.txt');
          await writeFile(messagePath, prompt, { flag: 'wx', mode: 0o600 });
          await dispatched(messageId, ref);
          input.signal.throwIfAborted();
          // Deliberate native CLI continuation, never a fallback from A2A.
          // A fresh confined process targets both identities; the existing
          // Gateway is untouched. Message content stays out of process arguments.
          owner = spawnProtocolProcess({
            command: sandbox.command,
            args: [
              ...sandbox.args,
              input.entrypoint,
              'agent',
              '--local',
              '--json',
              '--agent',
              selected.id,
              '--session-key',
              ref,
              '--session-id',
              expectedId,
              '--message-file',
              messagePath,
              '--timeout',
              String(Math.ceil(input.timeoutMs / 1000))
            ],
            cwd: input.cwd,
            env: {
              ...env,
              OPENCLAW_CONFIG_PATH: overlay,
              OPENCLAW_STATE_DIR: nativeRoot,
              XDG_CACHE_HOME: input.home,
              TMPDIR: input.home
            }
          });
          let output = '';
          let bytes = 0;
          owner.child.stdout.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 2 * 1024 * 1024) void owner?.close();
            else output += chunk.toString();
          });
          if (diagnostics) owner.child.stderr.on('data', diagnostics.output);
          else owner.child.stderr.resume();
          const code = await new Promise<number | null>((resolve, reject) => {
            owner!.child.once('error', reject);
            owner!.child.once('close', resolve);
          });
          input.signal.throwIfAborted();
          if (code !== 0 || bytes > 2 * 1024 * 1024)
            throw new Error('external_agent_native_process_failed');
          const result = record(JSON.parse(output));
          // The outcome file belongs to this single invocation's fresh directory.
          const outcome = record(JSON.parse(await readFile(outcomePath, 'utf8')));
          const successful = openClawResumeOutcomeConfirmed(outcome, ref, result, expectedId);
          if (successful) await dispatched(String(outcome.runId), ref);
          return {
            state: successful ? 'completed' : 'failed',
            output: (Array.isArray(result.payloads) ? result.payloads : [])
              .map(record)
              .map((row) => (typeof row.text === 'string' ? row.text : ''))
              .join('\n')
          };
        },
        async cancel() {
          await close();
          return true;
        }
      };
      return {
        protocol,
        verify: async () => {
          input.signal.throwIfAborted();
        },
        close
      };
    }
    owner = spawnProtocolProcess({
      command: sandbox.command,
      args: [...sandbox.args, input.entrypoint, 'gateway', 'run'],
      cwd: input.cwd,
      env: {
        ...env,
        OPENCLAW_CONFIG_PATH: overlay,
        OPENCLAW_STATE_DIR: state,
        XDG_CACHE_HOME: input.home,
        TMPDIR: input.home,
        OPENCLAW_GATEWAY_LOCK_DIR: input.home
      }
    });
    if (diagnostics) {
      owner.child.stdout.on('data', diagnostics.output);
      owner.child.stderr.on('data', diagnostics.output);
    } else {
      owner.child.stdout.resume();
      owner.child.stderr.resume();
    }
    const aborted = new AbortController();
    owner.child.once('error', () => aborted.abort());
    owner.child.once('exit', () => aborted.abort());
    const signal = AbortSignal.any([input.signal, aborted.signal]);
    let ready = false;
    for (let i = 0; i < 120; i++) {
      signal.throwIfAborted();
      try {
        const response = await fetch(`${origin}/.well-known/agent-card.json`, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
          redirect: 'error'
        });
        const card = record(await response.json());
        if (
          response.ok &&
          Array.isArray(card.supportedInterfaces) &&
          card.supportedInterfaces.some((raw) => {
            const face = record(raw);
            return (
              face.protocolBinding === 'JSONRPC' &&
              typeof face.protocolVersion === 'string' &&
              /^1(?:\.|$)/.test(face.protocolVersion) &&
              face.url === `${origin}/a2a/v1`
            );
          }) &&
          Array.isArray(card.skills) &&
          card.skills.some((skill) => record(skill).id === selected.id)
        ) {
          ready = true;
          break;
        }
      } catch {
        /* Owned gateway is still starting. */
      }
      await delay(500, undefined, { signal });
    }
    if (!ready) throw new Error('external_agent_gateway_not_ready');
    const listener = await execute(
      '/usr/sbin/lsof',
      ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'],
      { timeout: 3000 }
    );
    const pids = [
      ...new Set(
        listener.stdout
          .split('\n')
          .filter((line) => /^p\d+$/.test(line))
          .map((line) => line.slice(1))
      )
    ];
    if (!pids.length) throw new Error('external_agent_gateway_owner_unconfirmed');
    for (const pid of pids) {
      const group = await execute('/bin/ps', ['-p', pid, '-o', 'pgid='], { timeout: 3000 });
      if (Number(group.stdout.trim()) !== owner.child.pid)
        throw new Error('external_agent_gateway_owner_unconfirmed');
    }
    let sequence = 0,
      taskId = '',
      contextId = '';
    const request = async (method: string, params: Record<string, unknown>) => {
      const id = ++sequence;
      const response = await fetch(`${origin}/a2a/v1`, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
      });
      if (!response.ok) throw new Error(`external_agent_a2a_http_${response.status}`);
      const body = await response.text();
      if (Buffer.byteLength(body) > 2 * 1024 * 1024)
        throw new Error('external_agent_message_limit');
      const reply = record(JSON.parse(body));
      if (reply.id !== id || reply.jsonrpc !== '2.0' || reply.error)
        throw new Error('external_agent_a2a_protocol_failed');
      return record(reply.result);
    };
    const protocol: DesktopProtocol = {
      prepare: async () => null,
      async execute(prompt, messageId, dispatched) {
        let task = record(
          (
            await request('SendMessage', {
              message: { messageId, role: 'ROLE_USER', parts: [{ text: prompt }] },
              configuration: { returnImmediately: true }
            })
          ).task
        );
        if (typeof task.id !== 'string' || typeof task.contextId !== 'string')
          throw new Error('external_agent_a2a_task_required');
        taskId = task.id;
        contextId = task.contextId;
        await dispatched(taskId, contextId);
        for (;;) {
          input.onActivity?.({ protocol: 'a2a', value: task });
          const status = record(task.status).state;
          if (
            [
              'TASK_STATE_COMPLETED',
              'TASK_STATE_FAILED',
              'TASK_STATE_REJECTED',
              'TASK_STATE_CANCELED'
            ].includes(String(status))
          ) {
            const output = (Array.isArray(task.artifacts) ? task.artifacts : [])
              .flatMap((artifact) =>
                Array.isArray(record(artifact).parts)
                  ? (record(artifact).parts as unknown[]).map((part) =>
                      typeof record(part).text === 'string' ? record(part).text : ''
                    )
                  : []
              )
              .join('\n');
            // OpenClaw A2A can deliver an error message as COMPLETED. Its official
            // agent_end hook must independently confirm this exact native turn.
            let successful = false;
            if (status === 'TASK_STATE_COMPLETED') {
              for (let attempt = 0; attempt < 20; attempt++) {
                const value = await readFile(outcomePath, 'utf8').catch(() => '');
                if (value && Buffer.byteLength(value) <= 16_384) {
                  const outcome = record(JSON.parse(value));
                  if (
                    outcome.sessionKey ===
                    `agent:${selected.id}:a2a:default:direct:keeco:${contextId}`
                  ) {
                    successful = openClawOutcomeConfirmed(outcome, selected.id, contextId);
                    break;
                  }
                }
                await delay(100, undefined, { signal });
              }
            }
            return {
              state: successful
                ? 'completed'
                : status === 'TASK_STATE_CANCELED'
                  ? 'interrupted'
                  : 'failed',
              output
            };
          }
          // Native A2A permits 30 requests/minute per peer, including SendMessage.
          // Stay below that limit for long tasks and time spent awaiting approval.
          await delay(2500, undefined, { signal });
          task = await request('GetTask', { id: taskId });
          if (task.id !== taskId || task.contextId !== contextId)
            throw new Error('external_agent_a2a_task_mismatch');
        }
      },
      async cancel() {
        await close();
        return true;
      }
    };
    return {
      protocol,
      verify: async () => {
        signal.throwIfAborted();
      },
      close
    };
  } catch (error) {
    await close();
    throw error;
  }
}
