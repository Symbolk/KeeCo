import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { nativeAcpProtocol } from '../packages/plugins/src/builtin/external-agents/native-acp.js';
import { NativeAcpLibrary } from '../packages/plugins/src/builtin/external-agents/native-acp-library.js';
import { discoverNativeAcp } from '../packages/plugins/src/builtin/external-agents/native-acp-config.js';
import type { DesktopAgentRpc } from '../packages/plugins/src/builtin/external-agents/desktop-rpc.js';
import { externalAgentProviderSchema, sessionSubmissionRequestSchema } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
function peer(resume = true, http = true) {
  const rpc = {
    notifications: new Set<(method: string, params: Record<string, unknown>) => void>(),
    fail: vi.fn(), notify: vi.fn(), close: vi.fn(async () => {}),
    request: vi.fn(async (method: string, _params: Record<string, unknown>) => {
      if (method === 'initialize') return { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http }, sessionCapabilities: resume ? { resume: {}, list: {} } : {} } };
      if (method === 'session/new' || method === 'session/resume') return { sessionId: 'native-ref' };
      if (method === 'session/prompt') {
        for (const cb of rpc.notifications) {
          cb('session/update', { sessionId: 'other', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'wrong session' } } });
          cb('session/update', { sessionId: 'native-ref', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'answer' } } });
        }
        return { stopReason: 'end_turn' };
      }
      if (method === 'session/list') return { sessions: [{ sessionId: 'native-ref', cwd: '/repo', title: 'Original project' }] };
      throw new Error('unexpected method');
    })
  };
  return rpc;
}
const options = () => ({ cwd: '/repo', timeoutMs: 1000, signal: new AbortController().signal, mcpServers: [{ type: 'http', name: 'keeco-workspace', url: 'http://127.0.0.1/mcp' }] });
it('negotiates native resumption, binds the exact session, and treats cancel as unconfirmed', async () => {
  const rpc = peer();
  const protocol = nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, { ...options(), nativeSessionRef: 'native-ref' });
  expect(await protocol.prepare()).toBe('native-ref');
  expect(rpc.request.mock.calls.map(([m]) => m)).toEqual(['initialize', 'session/resume']);
  expect(rpc.request).toHaveBeenLastCalledWith('session/resume', expect.objectContaining({ sessionId: 'native-ref', cwd: '/repo', mcpServers: options().mcpServers }), 30_000);
  expect(await protocol.execute('user task', 'request', async () => {})).toEqual({ state: 'completed', output: 'answer' });
  expect(await protocol.cancel()).toBe(false);
  expect(rpc.notify).toHaveBeenCalledWith('session/cancel', { sessionId: 'native-ref' });
});
it('never falls back to a new task when resume or the controlled file port is unsupported', async () => {
  for (const [resume, http, reason] of [[false, true, 'resume_unsupported'], [true, false, 'workspace_mcp_unsupported']] as const) {
    const rpc = peer(resume, http);
    await expect(nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, { ...options(), nativeSessionRef: 'native-ref' }).prepare()).rejects.toThrow(reason);
    expect(rpc.request.mock.calls.map(([m]) => m)).toEqual(['initialize']);
  }
});
it.each(['deepseek-harness', 'openclaw', 'hermes-agent'] as const)('reads %s catalog without restoring a session or requesting a model', async (provider) => {
  const rpc = peer();
  const library = new NativeAcpLibrary(provider, async () => rpc);
  expect(await library.read()).toMatchObject({ state: 'ready', source: 'native-protocol', projects: [{ path: '/repo', name: 'repo' }], sessions: [{ externalRef: 'native-ref' }] });
  expect(rpc.request.mock.calls.map(([m]) => m)).toEqual(['initialize', 'session/list']);
  expect(rpc.close).toHaveBeenCalledOnce();
  await library.close();
  await expect(library.read()).rejects.toThrow('plugin_closed');
});
it('does not call a shell wrapper installed just to look like a native entrypoint', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-native-acp-'));
  roots.push(root);
  const bin = join(root, 'bin'); await mkdir(bin);
  await writeFile(join(bin, 'dsh'), '#!/bin/sh\ntouch should-not-exist\n', { mode: 0o700 });
  expect(await discoverNativeAcp('deepseek-harness', root, bin)).toEqual({ installed: true, config: null });
});
it.each(['deepseek-harness', 'hermes-agent'] as const)('accepts %s through the shared session/project contract', (provider) => {
  expect(externalAgentProviderSchema.parse(provider)).toBe(provider);
  expect(sessionSubmissionRequestSchema.safeParse({ submissionToken: 'test-token-1234567890', kind: 'advance', text: 'task', externalAgent: provider, externalProjectGrantId: newEntityId() }).success).toBe(true);
});
