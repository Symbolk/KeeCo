import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EXTERNAL_MODEL_ALIAS } from './model-relay.js';
import { userInfo } from 'node:os';
import { nativeDesktopProfile, spawnProtocolProcess } from '@keeco/agent-runtime';
import { DesktopAgentRpc, DesktopResourceDenied, record } from './desktop-rpc.js';
import type { DesktopHostInput } from './desktop-host.js';
import type { DesktopProtocol } from './desktop-protocols.js';
import { workspaceMcp } from './workspace-mcp.js';
import { createOpenClawHost } from './openclaw-host.js';
import { authenticateNativeAcp } from './native-acp-auth.js';
import {
  deepseekModelPatch,
  deepseekModelArgs,
  DSH_MODEL_OPTION,
  DSH_MODEL_TOKEN_ENV
} from './deepseek-model-patch.js';

/** Shared ACP adapter inside the existing Cordis connection and Run/Call owner. */
export function nativeAcpProtocol(
  rpc: DesktopAgentRpc,
  input: {
    cwd: string;
    provider?: string;
    onActivity?: (event: import('./agent-presentation.js').PresentationEvent) => void;
    nativeSessionRef?: string;
    timeoutMs: number;
    signal: AbortSignal;
    mcpServers: Record<string, unknown>[];
    /** Hermes accepts per-session HTTP MCP but omits mcpCapabilities in initialize. */
    httpMcpCompatibility?: boolean;
    /** Hermes cold restore loses a named custom provider's transport under its generic alias. */
    restoreNamedModel?: boolean;
    expectedModel?: string;
    expectedConfigModel?: string;
  }
): DesktopProtocol {
  let sessionId = '',
    output = '',
    active = false;
  const workspaceCalls = new Set<string>();
  let modelCommand: (() => void) | undefined;
  const modelCommandAvailable = new Promise<void>((resolve) => {
    modelCommand = resolve;
  });
  let modelReply: string | undefined;
  rpc.notifications.add((method, params) => {
    if (
      input.restoreNamedModel &&
      method === 'session/update' &&
      params.sessionId === input.nativeSessionRef
    ) {
      const update = record(params.update);
      if (
        update.sessionUpdate === 'available_commands_update' &&
        Array.isArray(update.availableCommands) &&
        update.availableCommands.some((raw) => record(raw).name === 'model')
      )
        modelCommand?.();
      if (
        modelReply !== undefined &&
        update.sessionUpdate === 'agent_message_chunk' &&
        typeof record(update.content).text === 'string'
      )
        modelReply += String(record(update.content).text).slice(0, 16_384 - modelReply.length);
    }
    if (!active || method !== 'session/update' || params.sessionId !== sessionId) return;
    const update = record(params.update),
      content = record(update.content);
    try {
      input.onActivity?.({ protocol: 'acp', value: update });
    } catch {
      rpc.fail();
      return;
    }
    if (
      update.sessionUpdate === 'tool_call' &&
      typeof update.toolCallId === 'string' &&
      [
        'mcp__keeco-workspace__read_file',
        'mcp__keeco-workspace__write_file',
        'mcp__keeco_workspace__read_file',
        'mcp__keeco_workspace__write_file'
      ].includes(String(update.title)) &&
      workspaceCalls.size < 100
    )
      workspaceCalls.add(update.toolCallId);
    if (
      update.sessionUpdate === 'agent_message_chunk' &&
      content.type === 'text' &&
      typeof content.text === 'string'
    ) {
      output += content.text;
      if (Buffer.byteLength(output) > 1024 * 1024) rpc.fail();
    }
  });
  return {
    async requestPermission(params) {
      const options = Array.isArray(params.options) ? params.options.map(record) : [];
      const call = record(params.toolCall);
      const option =
        active && params.sessionId === sessionId && workspaceCalls.delete(String(call.toolCallId))
          ? options.find(
              (option) => option.kind === 'allow_once' && typeof option.optionId === 'string'
            )
          : undefined;
      return {
        outcome: option
          ? { outcome: 'selected', optionId: option.optionId }
          : { outcome: 'cancelled' }
      };
    },
    async prepare() {
      input.signal.throwIfAborted();
      const init = record(
        await rpc.request(
          'initialize',
          {
            protocolVersion: 1,
            clientInfo: { name: 'KeeCo', version: '1' },
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false
            }
          },
          15_000
        )
      );
      if (init.protocolVersion !== 1) throw new Error('external_agent_acp_version_unsupported');
      await authenticateNativeAcp(input.provider ?? '', init, (method, params) =>
        rpc.request(method, params, 30_000)
      );
      const capabilities = record(init.agentCapabilities);
      if (record(capabilities.mcpCapabilities).http !== true && !input.httpMcpCompatibility)
        throw new Error('external_agent_acp_workspace_mcp_unsupported');
      let method = 'session/new';
      if (input.nativeSessionRef) {
        if (capabilities.loadSession === true) method = 'session/load';
        else if (record(capabilities.sessionCapabilities).resume) method = 'session/resume';
        else throw new Error('external_agent_native_resume_unsupported');
      }
      const raw = await rpc.request(
        method,
        {
          cwd: input.cwd,
          mcpServers: input.mcpServers,
          ...(input.nativeSessionRef ? { sessionId: input.nativeSessionRef } : {})
        },
        30_000
      );
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw new Error('external_agent_acp_session_required');
      const reply = record(raw);
      sessionId = input.nativeSessionRef ?? String(reply.sessionId ?? '');
      if (
        !sessionId ||
        sessionId.length > 4096 ||
        (reply.sessionId !== undefined && reply.sessionId !== sessionId)
      )
        throw new Error('external_agent_acp_session_required');
      if (input.expectedConfigModel) {
        const modelOption = (value: Record<string, unknown>) =>
          (Array.isArray(value.configOptions) ? value.configOptions.map(record) : []).find(
            (option) => option.category === 'model' && option.type === 'select'
          );
        const option = modelOption(reply);
        const choices = (Array.isArray(option?.options) ? option.options.map(record) : []).flatMap(
          (item) => (Array.isArray(item.options) ? item.options.map(record) : [item])
        );
        if (
          typeof option?.id !== 'string' ||
          !choices.some((choice) => choice.value === input.expectedConfigModel)
        )
          throw new Error('external_agent_model_binding_unconfirmed');
        if (option.currentValue !== input.expectedConfigModel) {
          // Resumed sessions may retain their old selection. Change only the session,
          // using a value the peer actually advertised, and verify its acknowledgement.
          const updated = record(
            await rpc.request(
              'session/set_config_option',
              {
                sessionId,
                configId: option.id,
                value: input.expectedConfigModel
              },
              15_000
            )
          );
          if (modelOption(updated)?.currentValue !== input.expectedConfigModel)
            throw new Error('external_agent_model_binding_unconfirmed');
        }
      } else if (input.expectedModel) {
        const current = record(reply.models).currentModelId;
        if (
          typeof current !== 'string' ||
          ![
            input.expectedModel,
            `keeco:${input.expectedModel}`,
            `custom:keeco:${input.expectedModel}`,
            `custom:${input.expectedModel}`
          ].includes(current)
        )
          throw new Error('external_agent_model_binding_unconfirmed');
      }
      if (input.nativeSessionRef && input.restoreNamedModel) {
        const models = record(reply.models);
        const current = models.currentModelId;
        // Only canonicalize an explicitly advertised, same-model named route.
        // Hermes' picker emits provider:model, while its command parser uses
        // custom:provider:model. Its set_model preserves the broken restored
        // endpoint; the advertised /model command rebuilds that named route.
        if (typeof current === 'string' && current.startsWith('custom:')) {
          const model = current.slice('custom:'.length);
          const provider = model.split('/')[0];
          const qualified = `${provider}:${model}`;
          if (
            model.includes('/') &&
            Array.isArray(models.availableModels) &&
            models.availableModels.some((raw) => record(raw).modelId === qualified)
          ) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
              await Promise.race([
                modelCommandAvailable,
                new Promise<never>((_resolve, reject) => {
                  timer = setTimeout(
                    () => reject(new Error('external_agent_model_command_unavailable')),
                    5000
                  );
                })
              ]);
              modelReply = '';
              const selected = record(
                await rpc.request(
                  'session/prompt',
                  {
                    sessionId,
                    prompt: [{ type: 'text', text: `/model custom:${qualified}` }]
                  },
                  30_000
                )
              );
              if (
                selected.stopReason !== 'end_turn' ||
                !modelReply.startsWith(`Model switched to: ${model}\nProvider: `)
              )
                throw new Error('external_agent_model_binding_unconfirmed');
            } finally {
              if (timer) clearTimeout(timer);
              modelReply = undefined;
            }
          }
        }
      }
      return sessionId;
    },
    async execute(prompt, messageId, dispatched) {
      input.signal.throwIfAborted();
      await dispatched(messageId, sessionId);
      output = '';
      active = true;
      try {
        const response = record(
          await rpc.request(
            'session/prompt',
            {
              sessionId,
              prompt: [{ type: 'text', text: prompt }]
            },
            input.timeoutMs
          )
        );
        input.signal.throwIfAborted();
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
        active = false;
      }
    },
    async cancel() {
      // Cancellation is a notification, not evidence that the runtime stopped.
      if (sessionId) rpc.notify('session/cancel', { sessionId });
      return false;
    }
  };
}

export async function createNativeAcpHost(
  input: DesktopHostInput,
  diagnostics?: { output(chunk: Buffer): void }
) {
  if (!input.nativeAcp || !input.fileIO || !input.nativeConfiguration)
    throw new Error('external_agent_native_bridge_contract');
  if (input.provider === 'openclaw') return createOpenClawHost(input);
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
  let rpc: DesktopAgentRpc | undefined;
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      rpc?.fail();
      try {
        const cleanup = await owner?.close();
        if (cleanup && !cleanup.released) throw new Error('external_agent_cleanup_unconfirmed');
      } finally {
        await mcp.close();
      }
    })());
  try {
    const sandbox = await nativeDesktopProfile({
      directory: input.home,
      project: input.cwd,
      executable: input.executable,
      runtimeExecutable: input.nativeAcp.runtimeExecutable ?? input.executable,
      readRoots: input.nativeAcp.readRoots,
      ...(input.nativeAcp.execEntrypoints
        ? { execEntrypoints: input.nativeAcp.execEntrypoints }
        : {}),
      stateRoots: input.nativeAcp.stateRoots,
      socketRoot: input.home,
      allowRuntimeChildren: true,
      ...(input.modelRelay
        ? { outboundPorts: [input.modelRelay.port, Number(new URL(mcp.url).port)] }
        : {})
    });
    input.signal.throwIfAborted();
    let managedDirectory: string | undefined;
    let deepseekPatch: string | undefined;
    if (input.modelRelay && input.provider === 'deepseek-harness') {
      deepseekPatch = join(input.home, 'model.patch.yml');
      await writeFile(
        deepseekPatch,
        JSON.stringify(deepseekModelPatch(input.modelRelay.url, input.modelRelay.access)),
        { mode: 0o600, flag: 'wx' }
      );
    } else if (input.modelRelay) {
      const relay = input.modelRelay;
      if (input.provider !== 'hermes-agent')
        throw new Error('external_agent_model_source_unsupported');
      // Do not shadow an existing administrator policy with a task overlay.
      if (
        await access('/etc/hermes').then(
          () => true,
          () => false
        )
      )
        throw new Error('external_agent_managed_policy_conflict');
      managedDirectory = join(input.home, 'model-policy');
      await mkdir(managedDirectory, { mode: 0o700 });
      await writeFile(
        join(managedDirectory, 'config.yaml'),
        JSON.stringify({
          model: { provider: 'keeco', default: EXTERNAL_MODEL_ALIAS },
          providers: {
            keeco: {
              base_url: `${relay.url}/v1`,
              api_key: relay.token,
              transport:
                relay.access.protocol === 'anthropic.messages'
                  ? 'anthropic_messages'
                  : 'chat_completions',
              default_model: EXTERNAL_MODEL_ALIAS,
              models: [EXTERNAL_MODEL_ALIAS],
              context_length: relay.access.contextLength,
              discover_models: false
            }
          },
          fallback_providers: [],
          fallback_model: null,
          auxiliary: Object.fromEntries(
            ['compression', 'vision', 'title_generation', 'web_extract'].map((name) => [
              name,
              { provider: 'keeco', model: EXTERNAL_MODEL_ALIAS, base_url: null, api_key: null }
            ])
          )
        }),
        { mode: 0o600, flag: 'wx' }
      );
    }
    owner = spawnProtocolProcess({
      command: sandbox.command,
      args: [
        ...sandbox.args,
        ...(deepseekPatch
          ? deepseekModelArgs(input.nativeAcp.args, deepseekPatch)
          : input.nativeAcp.args)
      ],
      cwd: input.cwd,
      env: {
        HOME: userInfo().homedir,
        PATH: process.env.PATH,
        TMPDIR: input.home,
        PYTHONDONTWRITEBYTECODE: '1',
        HERMES_ACP_SKIP_CONFIGURED_MCP: '1',
        NO_OPEN_BROWSER: '1',
        ...input.nativeAcp.environment,
        ...(deepseekPatch ? { [DSH_MODEL_TOKEN_ENV]: input.modelRelay!.token } : {}),
        ...(managedDirectory
          ? {
              HERMES_MANAGED_DIR: managedDirectory,
              NO_PROXY: '127.0.0.1,localhost,::1',
              no_proxy: '127.0.0.1,localhost,::1'
            }
          : {})
      }
    });
    if (diagnostics) owner.child.stderr.on('data', diagnostics.output);
    else owner.child.stderr.resume();
    const ended = new Promise<{ code: number; signal: null }>((resolve) => {
      owner!.child.once('error', () => resolve({ code: 1, signal: null }));
      owner!.child.once('close', (code) => resolve({ code: code ?? 1, signal: null }));
    });
    rpc = new DesktopAgentRpc(
      { stdin: owner.child.stdin, stdout: owner.child.stdout, wait: () => ended },
      true,
      (method, params) =>
        method === 'session/request_permission'
          ? (protocol?.requestPermission?.(params) ?? { outcome: { outcome: 'cancelled' } })
          : undefined
    );
    // Only KeeCo's explicit file port can write the project. Native tool permission
    // requests do not grant shell execution or bypass exact-content approvals.
    const protocol = nativeAcpProtocol(rpc, {
      ...input,
      ...(input.modelRelay
        ? input.provider === 'deepseek-harness'
          ? { expectedConfigModel: DSH_MODEL_OPTION }
          : { expectedModel: EXTERNAL_MODEL_ALIAS }
        : {}),
      httpMcpCompatibility: input.provider === 'hermes-agent',
      restoreNamedModel: input.provider === 'hermes-agent' && !input.modelRelay,
      mcpServers: [
        {
          type: 'http',
          name: 'keeco-workspace',
          url: mcp.url,
          headers: [{ name: 'Authorization', value: `Bearer ${mcp.secret}` }]
        }
      ]
    });
    return {
      protocol,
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
