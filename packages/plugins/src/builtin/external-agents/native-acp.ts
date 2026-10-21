import { userInfo } from 'node:os';
import { nativeDesktopProfile, spawnProtocolProcess } from '@keeco/agent-runtime';
import { DesktopAgentRpc, DesktopResourceDenied, record } from './desktop-rpc.js';
import type { DesktopHostInput } from './desktop-host.js';
import type { DesktopProtocol } from './desktop-protocols.js';
import { workspaceMcp } from './workspace-mcp.js';
import { createOpenClawHost } from './openclaw-host.js';

/** Shared ACP adapter inside the existing Cordis connection and Run/Call owner. */
export function nativeAcpProtocol(rpc: DesktopAgentRpc, input: {
  cwd: string; nativeSessionRef?: string; timeoutMs: number; signal: AbortSignal;
  mcpServers: Record<string, unknown>[];
  /** Hermes accepts per-session HTTP MCP but omits mcpCapabilities in initialize. */
  httpMcpCompatibility?: boolean;
}): DesktopProtocol {
  let sessionId = '', output = '', active = false;
  const workspaceCalls = new Set<string>();
  rpc.notifications.add((method, params) => {
    if (!active || method !== 'session/update' || params.sessionId !== sessionId) return;
    const update = record(params.update), content = record(update.content);
    if (update.sessionUpdate === 'tool_call' && typeof update.toolCallId === 'string' &&
        ['mcp__keeco-workspace__read_file', 'mcp__keeco-workspace__write_file'].includes(String(update.title)) && workspaceCalls.size < 100)
      workspaceCalls.add(update.toolCallId);
    if (update.sessionUpdate === 'agent_message_chunk' && content.type === 'text' && typeof content.text === 'string') {
      output += content.text;
      if (Buffer.byteLength(output) > 1024 * 1024) rpc.fail();
    }
  });
  return {
    async requestPermission(params) {
      const options = Array.isArray(params.options) ? params.options.map(record) : [];
      const call = record(params.toolCall);
      const option = active && params.sessionId === sessionId && workspaceCalls.delete(String(call.toolCallId))
        ? options.find((option) => option.kind === 'allow_once' && typeof option.optionId === 'string') : undefined;
      return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } };
    },
    async prepare() {
      input.signal.throwIfAborted();
      const init = record(await rpc.request('initialize', {
        protocolVersion: 1, clientInfo: { name: 'KeeCo', version: '1' },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }
      }, 15_000));
      if (init.protocolVersion !== 1) throw new Error('external_agent_acp_version_unsupported');
      const capabilities = record(init.agentCapabilities);
      if (record(capabilities.mcpCapabilities).http !== true && !input.httpMcpCompatibility)
        throw new Error('external_agent_acp_workspace_mcp_unsupported');
      let method = 'session/new';
      if (input.nativeSessionRef) {
        if (record(capabilities.sessionCapabilities).resume) method = 'session/resume';
        else if (capabilities.loadSession === true) method = 'session/load';
        else throw new Error('external_agent_native_resume_unsupported');
      }
      const reply = record(await rpc.request(method, {
        cwd: input.cwd, mcpServers: input.mcpServers,
        ...(input.nativeSessionRef ? { sessionId: input.nativeSessionRef } : {})
      }, 30_000));
      sessionId = input.nativeSessionRef ?? String(reply.sessionId ?? '');
      if (!sessionId || sessionId.length > 4096 ||
          (reply.sessionId !== undefined && reply.sessionId !== sessionId))
        throw new Error('external_agent_acp_session_required');
      return sessionId;
    },
    async execute(prompt, messageId, dispatched) {
      input.signal.throwIfAborted();
      await dispatched(messageId, sessionId);
      output = ''; active = true;
      try {
        const response = record(await rpc.request('session/prompt', {
          sessionId, prompt: [{ type: 'text', text: prompt }]
        }, input.timeoutMs));
        input.signal.throwIfAborted();
        return { state: response.stopReason === 'end_turn' ? 'completed' : response.stopReason === 'cancelled' ? 'interrupted' : 'failed', output };
      } finally { active = false; }
    },
    async cancel() {
      // Cancellation is a notification, not evidence that the runtime stopped.
      if (sessionId) rpc.notify('session/cancel', { sessionId });
      return false;
    }
  };
}

export async function createNativeAcpHost(input: DesktopHostInput) {
  if (!input.nativeAcp || !input.fileIO || !input.nativeConfiguration)
    throw new Error('external_agent_native_bridge_contract');
  if (input.provider === 'openclaw') return createOpenClawHost(input);
  const sandbox = await nativeDesktopProfile({
    directory: input.home, project: input.cwd, executable: input.executable,
    runtimeExecutable: input.nativeAcp.runtimeExecutable ?? input.executable, readRoots: input.nativeAcp.readRoots,
    ...(input.nativeAcp.execEntrypoints ? { execEntrypoints: input.nativeAcp.execEntrypoints } : {}),
    stateRoots: input.nativeAcp.stateRoots, socketRoot: input.home,
    allowRuntimeChildren: true
  });
  const files = input.fileIO;
  const mcp = await workspaceMcp({
    read: (...args) => files.read(...args),
    write: async (...args) => {
      if (!input.writable) throw new DesktopResourceDenied();
      await files.write(...args);
    }
  }, input.signal);
  let owner: ReturnType<typeof spawnProtocolProcess> | undefined;
  let rpc: DesktopAgentRpc | undefined;
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    rpc?.fail();
    try {
      const cleanup = await owner?.close();
      if (cleanup && !cleanup.released) throw new Error('external_agent_cleanup_unconfirmed');
    } finally { await mcp.close(); }
  })();
  try {
    input.signal.throwIfAborted();
    owner = spawnProtocolProcess({ command: sandbox.command, args: [...sandbox.args, ...input.nativeAcp.args], cwd: input.cwd,
      env: { HOME: userInfo().homedir, PATH: process.env.PATH, TMPDIR: input.home, PYTHONDONTWRITEBYTECODE: '1', HERMES_ACP_SKIP_CONFIGURED_MCP: '1', ...input.nativeAcp.environment }
    });
    owner.child.stderr.resume();
    const ended = new Promise<{ code: number; signal: null }>((resolve) => {
      owner!.child.once('error', () => resolve({ code: 1, signal: null }));
      owner!.child.once('close', (code) => resolve({ code: code ?? 1, signal: null }));
    });
    let protocol: DesktopProtocol | undefined;
    rpc = new DesktopAgentRpc({ stdin: owner.child.stdin, stdout: owner.child.stdout, wait: () => ended }, true,
      (method, params) => method === 'session/request_permission' ? protocol?.requestPermission?.(params) ?? { outcome: { outcome: 'cancelled' } } : undefined);
    // Only KeeCo's explicit file port can write the project. Native tool permission
    // requests do not grant shell execution or bypass exact-content approvals.
    protocol = nativeAcpProtocol(rpc, { ...input, httpMcpCompatibility: input.provider === 'hermes-agent', mcpServers: [{
      type: 'http', name: 'keeco-workspace', url: mcp.url,
      headers: [{ name: 'Authorization', value: `Bearer ${mcp.secret}` }]
    }] });
    return { protocol, verify: async () => { input.signal.throwIfAborted(); }, close };
  } catch (error) { await close(); throw error; }
}
