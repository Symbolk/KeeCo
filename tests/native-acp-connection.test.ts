import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { nativeAcpProtocol } from '../packages/plugins/src/builtin/external-agents/native-acp.js';
import { NativeAcpLibrary } from '../packages/plugins/src/builtin/external-agents/native-acp-library.js';
import { discoverNativeAcp } from '../packages/plugins/src/builtin/external-agents/native-acp-config.js';
import type { DesktopAgentRpc } from '../packages/plugins/src/builtin/external-agents/desktop-rpc.js';
import { externalAgentProviderSchema, sessionSubmissionRequestSchema } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import {
  deepseekModelPatch,
  deepseekModelArgs,
  DSH_MODEL_OPTION
} from '../packages/plugins/src/builtin/external-agents/deepseek-model-patch.js';

vi.mock('node:fs/promises', { spy: true });

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
function peer(resume = true, http = true) {
  const rpc = {
    notifications: new Set<(method: string, params: Record<string, unknown>) => void>(),
    fail: vi.fn(),
    notify: vi.fn(),
    close: vi.fn(async () => {}),
    request: vi.fn(
      async (
        method: string,
        _params: Record<string, unknown>
      ): Promise<Record<string, unknown>> => {
        if (method === 'initialize')
          return {
            protocolVersion: 1,
            agentCapabilities: {
              mcpCapabilities: { http },
              sessionCapabilities: resume ? { resume: {}, list: {} } : {}
            }
          };
        if (method === 'session/new' || method === 'session/resume')
          return { sessionId: 'native-ref' };
        if (method === 'session/prompt') {
          for (const cb of rpc.notifications) {
            cb('session/update', {
              sessionId: 'other',
              update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: 'wrong session' }
              }
            });
            cb('session/update', {
              sessionId: 'native-ref',
              update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: 'answer' }
              }
            });
          }
          return { stopReason: 'end_turn' };
        }
        if (method === 'session/list')
          return {
            sessions: [{ sessionId: 'native-ref', cwd: '/repo', title: 'Original project' }]
          };
        throw new Error('unexpected method');
      }
    )
  };
  return rpc;
}
const options = () => ({
  cwd: '/repo',
  timeoutMs: 1000,
  signal: new AbortController().signal,
  mcpServers: [{ type: 'http', name: 'keeco-workspace', url: 'http://127.0.0.1/mcp' }]
});
it('restores Hermes only to its advertised named route for the exact same model', async () => {
  const rpc = peer();
  const request = rpc.request.getMockImplementation()!;
  rpc.request.mockImplementation(async (method, params) => {
    if (method === 'session/resume') {
      for (const callback of rpc.notifications)
        callback('session/update', {
          sessionId: 'native-ref',
          update: {
            sessionUpdate: 'available_commands_update',
            availableCommands: [{ name: 'model' }]
          }
        });
      return {
        sessionId: 'native-ref',
        models: {
          currentModelId: 'custom:provider/model',
          availableModels: [{ modelId: 'provider:provider/model' }]
        }
      };
    }
    if (method === 'session/prompt') {
      for (const callback of rpc.notifications)
        callback('session/update', {
          sessionId: 'native-ref',
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'Model switched to: provider/model\nProvider: custom' }
          }
        });
      return { stopReason: 'end_turn' };
    }
    return request(method, params);
  });
  await nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, {
    ...options(),
    nativeSessionRef: 'native-ref',
    restoreNamedModel: true
  }).prepare();
  expect(rpc.request).toHaveBeenCalledWith(
    'session/prompt',
    {
      sessionId: 'native-ref',
      prompt: [{ type: 'text', text: '/model custom:provider:provider/model' }]
    },
    30_000
  );
  expect(
    rpc.request.mock.calls.some(
      ([method]) => method === 'session/new' || method === 'session/set_model'
    )
  ).toBe(false);
});

it('does not infer a Hermes provider absent from the native model choices', async () => {
  const rpc = peer();
  const request = rpc.request.getMockImplementation()!;
  rpc.request.mockImplementation(async (method, params) =>
    method === 'session/resume'
      ? {
          sessionId: 'native-ref',
          models: {
            currentModelId: 'custom:provider/model',
            availableModels: [{ modelId: 'other:provider/model' }]
          }
        }
      : request(method, params)
  );
  await nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, {
    ...options(),
    nativeSessionRef: 'native-ref',
    restoreNamedModel: true
  }).prepare();
  expect(rpc.request.mock.calls.some(([method]) => method === 'session/set_model')).toBe(false);
});
it('places the DSH overlay after the interpreter entrypoint and existing profile overlays', () => {
  for (const prefix of [[], ['/installed/dsh/bin.js']]) {
    const args = [...prefix, '--profile', 'acp', '--patch', '/original.yml'];
    expect(deepseekModelArgs(args, '/run/model.yml')).toEqual([
      ...args,
      '--patch',
      '/run/model.yml'
    ]);
  }
  expect(() => deepseekModelArgs(['unknown-launcher'], '/run/model.yml')).toThrow(
    'model_overlay_unsupported'
  );
});
it('confirms DSH model selection through advertised ACP config options on new and resumed sessions', async () => {
  for (const resumed of [false, true]) {
    const rpc = peer();
    const original = rpc.request.getMockImplementation()!;
    const configOptions = (currentValue: string) => [
      {
        id: 'model',
        category: 'model',
        type: 'select',
        currentValue,
        options: [{ group: 'keeco', options: [{ value: DSH_MODEL_OPTION, name: 'KeeCo' }] }]
      }
    ];
    rpc.request.mockImplementation(async (method, params) => {
      if (method === 'session/new' || method === 'session/resume')
        return {
          sessionId: 'native-ref',
          configOptions: configOptions(resumed ? 'original' : DSH_MODEL_OPTION)
        };
      if (method === 'session/set_config_option') {
        expect(params).toEqual({
          sessionId: 'native-ref',
          configId: 'model',
          value: DSH_MODEL_OPTION
        });
        return { configOptions: configOptions(DSH_MODEL_OPTION) };
      }
      return original(method, params);
    });
    await nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, {
      ...options(),
      expectedConfigModel: DSH_MODEL_OPTION,
      ...(resumed ? { nativeSessionRef: 'native-ref' } : {})
    }).prepare();
    expect(rpc.request.mock.calls.filter(([m]) => m === 'session/set_config_option')).toHaveLength(
      resumed ? 1 : 0
    );
  }
});
it('refuses missing DSH model options and unconfirmed selection changes before prompting', async () => {
  for (const advertised of [false, true]) {
    const rpc = peer();
    const original = rpc.request.getMockImplementation()!;
    rpc.request.mockImplementation(async (method, params) => {
      if (method === 'session/new')
        return {
          sessionId: 'native-ref',
          configOptions: [
            {
              id: 'model',
              category: 'model',
              type: 'select',
              currentValue: 'original',
              options: advertised ? [{ value: DSH_MODEL_OPTION }] : []
            }
          ]
        };
      if (method === 'session/set_config_option') return { configOptions: [] };
      return original(method, params);
    });
    await expect(
      nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, {
        ...options(),
        expectedConfigModel: DSH_MODEL_OPTION
      }).prepare()
    ).rejects.toThrow('model_binding_unconfirmed');
    expect(rpc.request.mock.calls.some(([m]) => m === 'session/prompt')).toBe(false);
  }
});
it.each(['anthropic.messages', 'openai.chat'] as const)(
  'builds a DSH %s overlay with only a credential reference and the authorized route',
  (protocol) => {
    const patch = deepseekModelPatch('http://127.0.0.1:9876', {
      identifier: 'catalog',
      protocol,
      contextLength: 200000,
      maxOutputTokens: 8192,
      call: vi.fn()
    });
    expect(patch[0]).toMatchObject({
      id: 'llm-pi-ai',
      config: {
        providers: {
          keeco: {
            apiKeyEnv: 'KEECO_DSH_MODEL_RELAY_TOKEN',
            api: protocol === 'anthropic.messages' ? 'anthropic-messages' : 'openai-completions',
            baseURL:
              protocol === 'anthropic.messages'
                ? 'http://127.0.0.1:9876'
                : 'http://127.0.0.1:9876/v1'
          }
        }
      }
    });
    expect(JSON.stringify(patch)).not.toContain('api_key');
  }
);
it('negotiates native resumption, binds the exact session, and treats cancel as unconfirmed', async () => {
  const rpc = peer();
  const protocol = nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, {
    ...options(),
    nativeSessionRef: 'native-ref'
  });
  expect(await protocol.prepare()).toBe('native-ref');
  expect(rpc.request.mock.calls.map(([m]) => m)).toEqual(['initialize', 'session/resume']);
  expect(rpc.request).toHaveBeenLastCalledWith(
    'session/resume',
    expect.objectContaining({
      sessionId: 'native-ref',
      cwd: '/repo',
      mcpServers: options().mcpServers
    }),
    30_000
  );
  expect(await protocol.execute('user task', 'request', async () => {})).toEqual({
    state: 'completed',
    output: 'answer'
  });
  expect(await protocol.cancel()).toBe(false);
  expect(rpc.notify).toHaveBeenCalledWith('session/cancel', { sessionId: 'native-ref' });
});
it('never falls back to a new task when resume or the controlled file port is unsupported', async () => {
  for (const [resume, http, reason] of [
    [false, true, 'resume_unsupported'],
    [true, false, 'workspace_mcp_unsupported']
  ] as const) {
    const rpc = peer(resume, http);
    await expect(
      nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, {
        ...options(),
        nativeSessionRef: 'native-ref'
      }).prepare()
    ).rejects.toThrow(reason);
    expect(rpc.request.mock.calls.map(([m]) => m)).toEqual(['initialize']);
  }
});
it('prefers native load over resume and rejects missing session replies', async () => {
  for (const reply of [{}, null]) {
    const rpc = peer();
    rpc.request.mockImplementation(async (method) => {
      if (method === 'initialize')
        return {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: true,
            mcpCapabilities: { http: true },
            sessionCapabilities: { resume: {} }
          }
        };
      // Deliberately malformed wire payload exercises runtime validation.
      if (method === 'session/load') return reply as Record<string, unknown>;
      throw new Error('unexpected method');
    });
    const protocol = nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, {
      ...options(),
      nativeSessionRef: 'native-ref'
    });
    if (reply) expect(await protocol.prepare()).toBe('native-ref');
    else await expect(protocol.prepare()).rejects.toThrow('session_required');
    expect(rpc.request.mock.calls.map(([method]) => method)).toEqual([
      'initialize',
      'session/load'
    ]);
  }
});
it('permits a broker tool once only within its active session and never approves native shell', async () => {
  const rpc = peer();
  const protocol = nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, options());
  await protocol.prepare();
  const params = (sessionId = 'native-ref') => ({
    sessionId,
    toolCall: { toolCallId: 'file-call' },
    options: [
      { optionId: 'once', kind: 'allow_once' },
      { optionId: 'always', kind: 'allow_always' }
    ]
  });
  const denied = { outcome: { outcome: 'cancelled' } };
  expect(await protocol.requestPermission!(params())).toEqual(denied);
  rpc.request.mockImplementation(async (method) => {
    expect(method).toBe('session/prompt');
    const announce = (title: string) => {
      for (const callback of rpc.notifications)
        callback('session/update', {
          sessionId: 'native-ref',
          update: { sessionUpdate: 'tool_call', toolCallId: 'file-call', title }
        });
    };
    announce('shell');
    expect(await protocol.requestPermission!(params())).toEqual(denied);
    announce('mcp__keeco_workspace__write_file');
    expect(await protocol.requestPermission!(params('other-session'))).toEqual(denied);
    expect(await protocol.requestPermission!(params())).toEqual({
      outcome: { outcome: 'selected', optionId: 'once' }
    });
    expect(await protocol.requestPermission!(params())).toEqual(denied);
    return { stopReason: 'end_turn' };
  });
  await protocol.execute('task', 'request', async () => {});
  expect(await protocol.requestPermission!(params())).toEqual(denied);
});
it.each(['deepseek-harness', 'openclaw', 'hermes-agent'] as const)(
  'reads %s catalog without restoring a session or requesting a model',
  async (provider) => {
    const rpc = peer();
    const library = new NativeAcpLibrary(provider, async () => rpc);
    expect(await library.read()).toMatchObject({
      state: 'ready',
      source: 'native-protocol',
      projects: [{ path: '/repo', name: 'repo' }],
      sessions: [{ externalRef: 'native-ref' }]
    });
    expect(rpc.request.mock.calls.map(([m]) => m)).toEqual(['initialize', 'session/list']);
    expect(rpc.close).toHaveBeenCalledOnce();
    await library.close();
    await expect(library.read()).rejects.toThrow('plugin_closed');
  }
);
it('does not call a shell wrapper installed just to look like a native entrypoint', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-native-acp-'));
  roots.push(root);
  const bin = join(root, 'bin');
  await mkdir(bin);
  await writeFile(join(bin, 'dsh'), '#!/bin/sh\ntouch should-not-exist\n', { mode: 0o700 });
  expect(await discoverNativeAcp('deepseek-harness', root, bin)).toEqual({
    installed: true,
    config: null
  });
});

it('continues discovery when an executable candidate disappears after the access check', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-native-acp-'));
  roots.push(root);
  const first = join(root, 'first');
  const second = join(root, 'second');
  await mkdir(first);
  await mkdir(second);
  for (const bin of [first, second])
    await writeFile(join(bin, 'dsh'), '#!/usr/bin/env node\n', { mode: 0o700 });
  const entrypoint = await realpath(join(second, 'dsh'));
  vi.mocked(realpath).mockRejectedValueOnce(
    Object.assign(new Error('Candidate disappeared'), { code: 'ENOENT' })
  );

  expect(
    await discoverNativeAcp('deepseek-harness', root, [first, second].join(delimiter))
  ).toMatchObject({ installed: true, config: { entrypoint, executable: process.execPath } });
});
it.each(['deepseek-harness', 'hermes-agent'] as const)(
  'accepts %s through the shared session/project contract',
  (provider) => {
    expect(externalAgentProviderSchema.parse(provider)).toBe(provider);
    expect(
      sessionSubmissionRequestSchema.safeParse({
        submissionToken: 'test-token-1234567890',
        kind: 'advance',
        text: 'task',
        externalAgent: provider,
        externalProjectGrantId: newEntityId()
      }).success
    ).toBe(true);
  }
);

it('requires the selected model to be confirmed by native ACP before dispatch', async () => {
  for (const model of [
    'keeco-model',
    'keeco:keeco-model',
    'custom:keeco:keeco-model',
    'custom:keeco-model',
    'unrelated-keeco-model',
    'native-default'
  ]) {
    const rpc = peer();
    const original = rpc.request.getMockImplementation()!;
    rpc.request.mockImplementation(async (method, params) =>
      method === 'session/new'
        ? { sessionId: 'native-ref', models: { currentModelId: model } }
        : original(method, params)
    );
    const protocol = nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, {
      ...options(),
      expectedModel: 'keeco-model'
    });
    if (
      [
        'keeco-model',
        'keeco:keeco-model',
        'custom:keeco:keeco-model',
        'custom:keeco-model'
      ].includes(model)
    )
      expect(await protocol.prepare()).toBe('native-ref');
    else await expect(protocol.prepare()).rejects.toThrow('model_binding_unconfirmed');
    expect(rpc.request.mock.calls.some(([method]) => method === 'session/prompt')).toBe(false);
  }
});

it('forwards only active owned-session presentation events, excluding resumed history and other sessions', async () => {
  const rpc = peer();
  const request = rpc.request.getMockImplementation()!;
  rpc.request.mockImplementation(async (method, params) => {
    if (method === 'session/resume')
      for (const callback of rpc.notifications)
        callback('session/update', {
          sessionId: 'native-ref',
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'old history' }
          }
        });
    return request(method, params);
  });
  const onActivity = vi.fn();
  const protocol = nativeAcpProtocol(rpc as unknown as DesktopAgentRpc, {
    ...options(),
    nativeSessionRef: 'native-ref',
    onActivity
  });
  await protocol.prepare();
  expect(onActivity).not.toHaveBeenCalled();
  await protocol.execute('task', 'm', async () => {});
  expect(onActivity).toHaveBeenCalledTimes(1);
  expect(onActivity).toHaveBeenCalledWith({
    protocol: 'acp',
    value: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'answer' } }
  });
  for (const callback of rpc.notifications)
    callback('session/update', {
      sessionId: 'native-ref',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'late' } }
    });
  expect(onActivity).toHaveBeenCalledTimes(1);
});
