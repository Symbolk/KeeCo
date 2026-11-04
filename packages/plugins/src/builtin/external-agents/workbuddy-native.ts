import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createConnection } from 'node:net';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { userInfo } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { newEntityId } from '@keeco/ids';
import { nativeDesktopProfile } from '@keeco/agent-runtime';
import { DesktopAgentRpc, DesktopResourceDenied, record } from './desktop-rpc.js';
import { workbuddyHttp } from './workbuddy-http.js';
import type { DesktopHostInput } from './desktop-host.js';
import type { DesktopProtocol } from './desktop-protocols.js';

const execute = promisify(execFile);
// These digests are WorkBuddy's socket-name convention, not entity IDs or secrets.
const socketHash = (value: string, length: number) =>
  createHash('sha1').update(value).digest('hex').slice(0, length);
const nativeApp = '/Applications/WorkBuddy.app';

/** No credential files, process environment or existing conversations are read. */
export async function workbuddyBroker() {
  if (process.platform !== 'darwin') throw new Error('external_agent_isolation_unavailable');
  const user = userInfo();
  const { stdout } = await execute('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { timeout: 3000 });
  const root = await realpath(
    join(
      stdout.trim(),
      `wb-${socketHash(String(user.uid), 6)}`,
      socketHash(join(user.homedir, '.workbuddy'), 12)
    )
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw new Error('external_agent_native_broker_unavailable');
    throw error;
  });
  const directory = await lstat(root);
  if (!directory.isDirectory() || directory.uid !== user.uid || directory.mode & 0o077)
    throw new Error('external_agent_native_broker_untrusted');
  const names = (await readdir(root)).filter((name) => /^sidecar-[a-f0-9]{8}\.sock$/.test(name));
  if (names.length !== 1) throw new Error('external_agent_native_broker_unavailable');
  const path = join(root, names[0]!);
  const info = await lstat(path);
  if (!info.isSocket() || info.uid !== user.uid)
    throw new Error('external_agent_native_broker_untrusted');
  const socket = createConnection(path);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('external_agent_native_broker_timeout')),
        3000
      );
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  } catch (error) {
    socket.destroy();
    if (['ECONNREFUSED', 'ENOENT'].includes(String((error as NodeJS.ErrnoException).code)))
      throw new Error('external_agent_native_broker_unavailable', { cause: error });
    throw error;
  }
  const ended = new Promise<{ code: number; signal: null }>((resolve) => {
    socket.once('close', () => resolve({ code: 0, signal: null }));
  });
  const rpc = new DesktopAgentRpc({ stdin: socket, stdout: socket, wait: () => ended }, true);
  try {
    const ping = record(await rpc.request('sidecar.ping', {}, 3000));
    if (ping.version !== 6 || !Number.isSafeInteger(ping.pid) || Number(ping.pid) <= 1)
      throw new Error('external_agent_native_broker_version');
    // Only inspect executable identity; never publish the command line (it may
    // include the broker's own lifecycle token).
    const process = await execute('/bin/ps', ['-p', String(ping.pid), '-o', 'command='], {
      timeout: 3000
    });
    if (!process.stdout.includes(`${nativeApp}/Contents/Resources/app.asar/main/sidecar-entry.js`))
      throw new Error('external_agent_native_broker_untrusted');
    const sockets = await execute('/usr/sbin/lsof', ['-a', '-p', String(ping.pid), '-U', '-Fn'], {
      timeout: 3000
    });
    const ownedPaths = await Promise.all(
      sockets.stdout
        .split('\n')
        .filter((line) => line.startsWith('n/'))
        .map((line) => realpath(line.slice(1)).catch(() => ''))
    );
    if (!ownedPaths.includes(path)) throw new Error('external_agent_native_broker_untrusted');
    return {
      root,
      rpc,
      close() {
        rpc.fail();
        socket.destroy();
      }
    };
  } catch (error) {
    rpc.fail();
    socket.destroy();
    if (['ECONNREFUSED', 'ENOENT'].includes(String((error as NodeJS.ErrnoException).code)))
      throw new Error('external_agent_native_broker_unavailable', { cause: error });
    throw error;
  }
}

async function startWorkbuddyBroker(signal: AbortSignal) {
  try {
    return await workbuddyBroker();
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'external_agent_native_broker_unavailable')
      throw error;
  }
  signal.throwIfAborted();
  // Only an explicitly delegated task may launch the installed app. Discovery
  // and status checks never launch apps or create native conversations.
  await execute('/usr/bin/open', ['-g', '-j', nativeApp], { timeout: 10_000, signal });
  for (let attempt = 0; attempt < 30; attempt++) {
    await delay(300, undefined, { signal });
    try {
      return await workbuddyBroker();
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'external_agent_native_broker_unavailable')
        throw error;
    }
  }
  throw new Error('external_agent_native_broker_unavailable');
}

/**
 * The original broker performs its credential bootstrap directly with its own
 * CLI. KeeCo only owns a new session and its stdio; it never receives the
 * bootstrap payload, account token, or decryption material.
 */
export async function createWorkbuddyNativeHost(input: DesktopHostInput) {
  if (input.provider !== 'workbuddy' || !input.fileIO || !input.nativeConfiguration)
    throw new Error('external_agent_native_bridge_contract');
  if (
    input.resourceRoot !== join(nativeApp, 'Contents/Resources') ||
    (await realpath(input.executable)) !==
      (await realpath(join(nativeApp, 'Contents/MacOS/Electron')))
  )
    throw new Error('external_agent_native_broker_untrusted');
  const broker = await startWorkbuddyBroker(input.signal);
  const nativeHome = userInfo().homedir;
  const sessionId = newEntityId();
  const gatewayPassword = randomBytes(32).toString('hex');
  let runtimeId = '';
  let pid = 0;
  let transport: Awaited<ReturnType<typeof workbuddyHttp>> | undefined;
  let rpc: DesktopAgentRpc | undefined;
  let remoteSession = '';
  let output = '';
  let turnActive = false;
  let closing: Promise<void> | undefined;
  let created = false;
  const close = () =>
    (closing ??= (async () => {
      rpc?.fail();
      transport?.close();
      try {
        if (created)
          await broker.rpc.request(
            'session.kill',
            {
              sessionId,
              ...(runtimeId ? { expectedRuntimeId: runtimeId } : {})
            },
            5000
          );
        if (pid) {
          for (let attempt = 0; attempt < 30; attempt++) {
            try {
              process.kill(pid, 0);
            } catch {
              return;
            }
            await delay(100);
          }
          throw new Error('external_agent_cleanup_unconfirmed');
        }
      } finally {
        broker.close();
      }
    })());
  try {
    const sandbox = await nativeDesktopProfile({
      directory: input.home,
      project: input.cwd,
      executable: input.executable,
      runtimeExecutable: join(
        input.resourceRoot,
        '../Frameworks/Electron Framework.framework/Electron Framework'
      ),
      readRoots: [
        nativeApp,
        join(nativeHome, 'Library/Application Support/CodeBuddyExtension/Data/Public')
      ],
      stateRoots: [
        join(nativeHome, '.workbuddy'),
        join(nativeHome, 'Library/Application Support/CodeBuddyExtension/Data/Public/auth')
      ],
      socketRoot: broker.root
    });
    input.signal.throwIfAborted();
    created = true; // Own this UUID before dispatch, including an uncertain reply.
    const child = record(
      await broker.rpc.request(
        'session.create',
        {
          sessionId,
          command: sandbox.command,
          cwd: input.cwd,
          port: 0,
          args: [
            ...sandbox.args,
            input.entrypoint,
            '--serve',
            '--acp',
            '--acp-transport',
            'streamable-http',
            '--permission-mode',
            'default',
            '--tools',
            input.writable ? 'Read,TodoWrite,Write,Edit' : 'Read,TodoWrite',
            '--strict-mcp-config',
            '--mcp-config',
            '{"mcpServers":{}}',
            '--setting-sources',
            'user',
            '--settings',
            JSON.stringify({
              permissions: {
                allow: ['TodoWrite'],
                ask: ['Write', 'Edit'],
                deny: ['Bash', 'Agent', 'Task', 'NotebookEdit']
              },
              disableAllHooks: true,
              hooks: {},
              disableWorkflows: true
            }),
            ...(input.nativeSessionRef ? [] : ['--no-session-persistence']),
            '--host',
            '127.0.0.1',
            ...(input.model ? ['--model', input.model] : [])
          ],
          env: {
            HOME: nativeHome,
            ELECTRON_RUN_AS_NODE: '1',
            CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1',
            CODEBUDDY_CONFIG_DIR: join(nativeHome, '.workbuddy'),
            WORKBUDDY_CONFIG_DIR: join(nativeHome, '.workbuddy'),
            CODEBUDDY_GATEWAY_AUTH: 'password',
            CODEBUDDY_GATEWAY_PASSWORD: gatewayPassword,
            DISABLE_TELEMETRY: '1',
            CODEBUDDY_CODE_ENABLE_TELEMETRY: '0',
            CODEBUDDY_DISABLE_PLUGIN_INSTALLS: '1',
            CODEBUDDY_DISABLE_EXTENDED_PLUGIN_HOOKS: '1',
            CODEBUDDY_CODE_DISABLE_AUTO_MEMORY: '1',
            CODEBUDDY_DISABLE_WORKFLOWS: '1'
          }
        },
        45_000
      )
    );
    if (
      child.sessionId !== sessionId ||
      typeof child.runtimeId !== 'string' ||
      !child.runtimeId ||
      typeof child.socketPath !== 'string' ||
      !Number.isSafeInteger(child.pid) ||
      Number(child.pid) <= 1
    )
      throw new Error('external_agent_native_broker_contract');
    runtimeId = child.runtimeId;
    pid = Number(child.pid);
    if (typeof child.acpEndpoint !== 'string')
      throw new Error('external_agent_native_broker_contract');
    const endpoint = new URL(child.acpEndpoint);
    if (endpoint.hostname !== '127.0.0.1' || !endpoint.port)
      throw new Error('external_agent_native_endpoint_invalid');
    // Bind HTTP to the process just created, not a user-supplied local URL or
    // an existing native conversation. Never log returned connection tokens.
    const listener = await execute(
      '/usr/sbin/lsof',
      ['-a', '-p', String(pid), '-nP', `-iTCP:${endpoint.port}`, '-sTCP:LISTEN', '-Fpn'],
      { timeout: 3000 }
    );
    if (
      !listener.stdout.split('\n').includes(`p${pid}`) ||
      !listener.stdout.split('\n').includes(`n127.0.0.1:${endpoint.port}`)
    )
      throw new Error('external_agent_native_endpoint_untrusted');
    transport = await workbuddyHttp(child.acpEndpoint, input.signal, gatewayPassword);
    rpc = new DesktopAgentRpc(transport, true, async (method, params) => {
      if (!turnActive || params.sessionId !== remoteSession || input.signal.aborted)
        throw new DesktopResourceDenied();
      if (method === 'session/request_permission') {
        const tool = record(params.toolCall);
        const name = String(record(tool._meta)['codebuddy.ai/toolName'] ?? '').trim();
        const options = Array.isArray(params.options) ? params.options.map(record) : [];
        // This only allows the runtime to reach the host file port. Every write
        // still receives its own exact-content KeeCo approval in fileIO.write.
        const option = ['Read', 'Write', 'Edit'].includes(name)
          ? options.find(
              (option) => option.kind === 'allow_once' && typeof option.optionId === 'string'
            )
          : undefined;
        return {
          outcome: option
            ? { outcome: 'selected', optionId: option.optionId }
            : { outcome: 'cancelled' }
        };
      }
      try {
        if (method === 'fs/read_text_file' && typeof params.path === 'string')
          return { content: await input.fileIO!.read(params.path, params.line, params.limit) };
        if (
          method === 'fs/write_text_file' &&
          input.writable &&
          typeof params.path === 'string' &&
          typeof params.content === 'string'
        ) {
          await input.fileIO!.write(params.path, params.content);
          return {};
        }
      } catch {
        throw new DesktopResourceDenied();
      }
      throw new DesktopResourceDenied();
    });
    rpc.notifications.add((method, params) => {
      if (method !== 'session/update' || params.sessionId !== remoteSession || !turnActive) return;
      const update = record(params.update),
        content = record(update.content);
      try {
        input.onActivity?.({ protocol: 'acp', value: update });
      } catch {
        rpc!.fail();
        return;
      }
      if (
        update.sessionUpdate === 'agent_message_chunk' &&
        content.type === 'text' &&
        typeof content.text === 'string'
      ) {
        output += content.text;
        if (Buffer.byteLength(output) > 1024 * 1024) rpc!.fail();
      }
    });
    let initialization: Promise<Record<string, unknown>> | undefined;
    const initialize = () =>
      (initialization ??= (async () => {
        const init = record(
          await rpc!.request(
            'initialize',
            {
              protocolVersion: 1,
              clientInfo: { name: 'KeeCo', version: '1' },
              clientCapabilities: {
                fs: { readTextFile: true, writeTextFile: !!input.writable },
                terminal: false
              }
            },
            15_000
          )
        );
        if (init.protocolVersion !== 1) throw new Error('external_agent_acp_version_unsupported');
        return init;
      })());
    const protocol: DesktopProtocol = {
      async prepare() {
        const init = await initialize();
        if (input.nativeSessionRef) {
          if (record(init.agentCapabilities).loadSession !== true)
            throw new Error('native_session_load_unsupported');
          remoteSession = input.nativeSessionRef;
          await rpc!.request(
            'session/load',
            {
              sessionId: remoteSession,
              cwd: input.cwd,
              mcpServers: []
            },
            30_000
          );
          return remoteSession;
        }
        const session = record(
          await rpc!.request('session/new', { cwd: input.cwd, mcpServers: [] }, 30_000)
        );
        if (typeof session.sessionId !== 'string' || !session.sessionId)
          throw new Error('external_agent_acp_session_required');
        remoteSession = session.sessionId;
        return remoteSession;
      },
      async execute(prompt, messageId, dispatched) {
        input.signal.throwIfAborted();
        await dispatched(messageId, remoteSession);
        turnActive = true;
        try {
          const response = record(
            await rpc!.request(
              'session/prompt',
              {
                sessionId: remoteSession,
                prompt: [{ type: 'text', text: prompt }]
              },
              input.timeoutMs
            )
          );
          return {
            state:
              response.stopReason === 'end_turn'
                ? 'completed'
                : response.stopReason === 'cancelled'
                  ? 'interrupted'
                  : 'failed',
            output
          };
        } finally {
          turnActive = false;
        }
      },
      async cancel() {
        await close();
        return true; // close verifies the owned child is gone.
      }
    };
    return {
      protocol,
      // Read-only discovery does not create or load an agent conversation.
      inspectCatalog: async () => {
        const init = await initialize();
        const capabilities = record(init.agentCapabilities);
        const sessions = record(capabilities.sessionCapabilities);
        const canList = !!sessions.list && typeof sessions.list === 'object';
        const pages: Record<string, unknown>[] = [];
        const cursors = new Set<string>();
        let cursor = '';
        if (canList)
          do {
            const page = record(
              await rpc!.request('session/list', cursor ? { cursor } : {}, 15_000)
            );
            if (!Array.isArray(page.sessions)) throw new Error('external_agent_catalog_invalid');
            pages.push(...page.sessions.slice(0, 500 - pages.length).map(record));
            cursor = typeof page.nextCursor === 'string' ? page.nextCursor : '';
            if (cursor && cursors.has(cursor)) throw new Error('external_agent_catalog_cursor');
            if (cursor) cursors.add(cursor);
          } while (cursor && pages.length < 500);
        return {
          protocolVersion: init.protocolVersion,
          canList,
          canLoad: capabilities.loadSession === true,
          sessions: pages,
          truncated: !!cursor
        };
      },
      verify: async () => {
        input.signal.throwIfAborted();
      },
      close
    };
  } catch (error) {
    await close();
    throw error;
  }
}
