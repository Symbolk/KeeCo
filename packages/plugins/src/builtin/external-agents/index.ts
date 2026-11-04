export * from './native-running.js';
export * from './memory-port.js';
export { workspaceMcp } from './workspace-mcp.js';
import type { ExternalAgentMemoryFactory } from './memory-port.js';
import { isNativeAcpProvider, nativeAcpDefinitions } from './native-acp-config.js';
export * from './native-acp-config.js';
export * from './native-acp.js';
export * from './model-relay.js';
export * from './native-acp-library.js';
import { DesktopAgentConnection, type DesktopAgentConnectionConfig } from './desktop-connection.js';
import type { ExternalFileApproval } from './file-permission.js';
import { Ai4sConnection, type Ai4sConnectionConfig, type Ai4sServiceSpec } from './ai4s.js';
import type { ProjectAccess } from './project-grants.js';
export * from './project-grants.js';
export * from './desktop-connection.js';
export * from './ai4s.js';
import type { Context, Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { EXTERNAL_AGENT_DLP_NOTICE, EXTERNAL_AGENT_MODEL_CONTENT_POLICY } from '@keeco/contracts';
import type { RunRecord, RunStore } from '@keeco/agent-runtime';
import { ownBuiltinTools } from '../owned-tools.js';
import { sessionToolContext } from '../tool-context.js';
import type { BuiltinToolContribution } from '../types.js';
import {
  CodexConnection,
  CODEX_RUN_CAPABILITY,
  CODEX_STATUS_CAPABILITY,
  CODEX_RECONCILE_CAPABILITY,
  type CodexConnectionConfig,
  type CodexRpcFactory
} from './codex.js';
import type { ExternalAgentStore } from './store.js';
export * from './codex.js';
export * from './discovery.js';
export * from './library.js';
export * from './codex-library.js';
export * from './zcode-library.js';
export * from './catalog-links.js';
export * from './catalog-plugin.js';
export * from './setup.js';
export * from './store.js';
export * from './presentation.js';
export * from './claude.js';
import {
  ClaudeConnection,
  CLAUDE_RUN_CAPABILITY,
  CLAUDE_STATUS_CAPABILITY,
  CLAUDE_RECONCILE_CAPABILITY,
  type ClaudeConnectionConfig,
  type ClaudeProcessRunner
} from './claude.js';

export * from './opencode.js';
import {
  OpenCodeConnection,
  OPENCODE_RUN_CAPABILITY,
  OPENCODE_STATUS_CAPABILITY,
  OPENCODE_RECONCILE_CAPABILITY,
  type OpenCodeConnectionConfig,
  type OpenCodeHostFactory
} from './opencode.js';

export interface ExternalAgentAuthority {
  memory?(
    run: RunRecord,
    provider: 'codex' | 'claude-code',
    ownerId: string,
    authorize: () => Promise<void>
  ): ExternalAgentMemoryFactory;
  present?(run: RunRecord, activity: import('./store.js').StoredExternalActivity): Promise<void>;
  modelAccess?(
    run: RunRecord,
    identifier: string
  ): Promise<import('./model-relay.js').ExternalModelAccess>;
  nativeSession?(
    run: RunRecord,
    provider: string,
    project?: ProjectAccess
  ): Promise<string | undefined>;
  projectAccess?(
    run: RunRecord,
    provider: 'codex' | import('./desktop-protocols.js').DesktopProvider
  ): Promise<ProjectAccess | undefined>;
  approveFile?(
    run: RunRecord,
    request: ExternalFileApproval,
    signal: AbortSignal
  ): Promise<boolean>;
  /** Resolve authoritative ownerId, verify current Run, binding and capability. */
  authorize(
    run: RunRecord,
    capability: string,
    args: Record<string, unknown>,
    callId: string
  ): Promise<string>;
}
declare module '@keeco/cordis' {
  interface Context {
    deepseekHarnessConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: DesktopAgentConnection;
    };
    openClawConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: DesktopAgentConnection;
    };
    cursorConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: DesktopAgentConnection;
    };
    hermesAgentConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: DesktopAgentConnection;
    };
    zcodeConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: DesktopAgentConnection;
    };
    workbuddyConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: DesktopAgentConnection;
    };
    openCodeConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: OpenCodeConnection;
    };
    claudeConnection: { tools: readonly BuiltinToolContribution[]; connection: ClaudeConnection };
    codexConnection: { tools: readonly BuiltinToolContribution[]; connection: CodexConnection };
    ai4sLaserHealthMonitorConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: Ai4sConnection;
    };
    ai4sSteelFaultDiagnosisConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: Ai4sConnection;
    };
    ai4sMultiagentVerificationConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: Ai4sConnection;
    };
    ai4sMarketRegulationConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: Ai4sConnection;
    };
    ai4sEquityValuationConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: Ai4sConnection;
    };
    ai4sSpaceDataQualityConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: Ai4sConnection;
    };
    ai4sCapacitySchedulingConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: Ai4sConnection;
    };
    ai4sImpellerProcessConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: Ai4sConnection;
    };
    ai4sKaryotypeConnection: {
      tools: readonly BuiltinToolContribution[];
      connection: Ai4sConnection;
    };
  }
}

interface SharedPluginInput {
  store: ExternalAgentStore;
  runs: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>;
  authority: ExternalAgentAuthority;
  environment?: NodeJS.ProcessEnv;
}

export function createCodexCordisPlugin(
  input: SharedPluginInput & {
    config: CodexConnectionConfig;
    resolveConfig?: (ownerId: string) => Promise<CodexConnectionConfig>;
    factory?: CodexRpcFactory;
  }
): Plugin.Object {
  return createConnectionPlugin({
    ...input,
    provider: 'Codex',
    ...(input.resolveConfig
      ? {
          refresh: async (ownerId: string) =>
            new CodexConnection(
              await input.resolveConfig!(ownerId),
              input.store,
              input.factory,
              input.environment
            )
        }
      : {}),
    service: 'codexConnection',
    name: 'keeco-codex-connection',
    capabilities: {
      run: CODEX_RUN_CAPABILITY,
      status: CODEX_STATUS_CAPABILITY,
      reconcile: CODEX_RECONCILE_CAPABILITY
    },
    create: () =>
      new CodexConnection(
        input.config,
        input.store.forProvider('codex'),
        input.factory,
        input.environment
      ),
    runDescription:
      '通过 Codex App Server 委托任务；已关联的原生会话由 Codex 恢复上下文。访问已有项目须经 KeeCo 目录授权，文件修改通过受控 MCP 执行并逐次审批；可申请读取或更新当前授权范围内的 KeeCo 记忆，每次披露和修改须单独批准；不自动共享其他会话。',
    reconcileDescription:
      '核对本会话中结果未知的 Codex 任务，只查询已绑定的外部任务，不重试、不重新执行。无法确认时继续保留未知状态。'
  });
}

export function createClaudeCordisPlugin(
  input: SharedPluginInput & {
    config: ClaudeConnectionConfig;
    resolveConfig?: (ownerId: string) => Promise<ClaudeConnectionConfig>;
    runner?: ClaudeProcessRunner;
  }
): Plugin.Object {
  return createConnectionPlugin({
    ...input,
    provider: 'Claude Code',
    ...(input.resolveConfig
      ? {
          refresh: async (ownerId: string) =>
            new ClaudeConnection(
              await input.resolveConfig!(ownerId),
              input.store,
              input.runner,
              input.environment
            )
        }
      : {}),
    service: 'claudeConnection',
    name: 'keeco-claude-code-connection',
    capabilities: {
      run: CLAUDE_RUN_CAPABILITY,
      status: CLAUDE_STATUS_CAPABILITY,
      reconcile: CLAUDE_RECONCILE_CAPABILITY
    },
    create: () => new ClaudeConnection(input.config, input.store, input.runner, input.environment),
    runDescription:
      '通过桌面 Claude Code 连接委托任务。仅允许本会话任务目录的读取及配置许可的文件编辑，命令执行和权限提升关闭。API Key 连接可申请逐次批准的 KeeCo 记忆读写；OAuth 连接仍只使用明确提供的任务材料。不自动同步其他应用历史。',
    reconcileDescription:
      '检查本会话 Claude Code 的未知任务记录，不重试、不恢复执行。当前接口不能查询丢失的终态，无法确认的任务继续保留未知状态。'
  });
}

export function createOpenCodeCordisPlugin(
  input: SharedPluginInput & {
    config: OpenCodeConnectionConfig;
    resolveConfig?: (ownerId: string) => Promise<OpenCodeConnectionConfig>;
    factory?: OpenCodeHostFactory;
  }
): Plugin.Object {
  return createConnectionPlugin({
    ...input,
    provider: 'OpenCode',
    ...(input.resolveConfig
      ? {
          refresh: async (ownerId: string) =>
            new OpenCodeConnection(await input.resolveConfig!(ownerId), input.store, input.factory)
        }
      : {}),
    service: 'openCodeConnection',
    name: 'keeco-opencode-connection',
    capabilities: {
      run: OPENCODE_RUN_CAPABILITY,
      status: OPENCODE_STATUS_CAPABILITY,
      reconcile: OPENCODE_RECONCILE_CAPABILITY
    },
    create: () => new OpenCodeConnection(input.config, input.store, input.factory),
    runDescription:
      '通过桌面 OpenCode ACP 连接委托明确的任务材料。由宿主隔离文件和网络访问；不自动同步记忆或其他应用历史。权限提升请求默认拒绝。',
    reconcileDescription:
      '检查本会话 OpenCode 未知任务记录；ACP v1 不提供丢失终态查询，无法确认时继续保留未知，不重新执行。'
  });
}

export function createDesktopAgentCordisPlugin(
  input: SharedPluginInput & {
    config: DesktopAgentConnectionConfig;
    resolveConfig?: (ownerId: string) => Promise<DesktopAgentConnectionConfig>;
  }
): Plugin.Object {
  const provider = input.config.provider;
  return createConnectionPlugin({
    ...input,
    provider: isNativeAcpProvider(provider)
      ? nativeAcpDefinitions[provider].name
      : provider === 'zcode'
        ? 'ZCode'
        : 'WorkBuddy',
    service: (
      {
        cursor: 'cursorConnection',
        zcode: 'zcodeConnection',
        workbuddy: 'workbuddyConnection',
        'deepseek-harness': 'deepseekHarnessConnection',
        openclaw: 'openClawConnection',
        'hermes-agent': 'hermesAgentConnection'
      } as const
    )[provider],
    name: `keeco-${provider}-connection`,
    capabilities: {
      run: `external.${provider}.run`,
      status: `external.${provider}.status`,
      reconcile: `external.${provider}.reconcile`
    },
    create: () => new DesktopAgentConnection(input.config, input.store),
    ...(input.resolveConfig
      ? {
          refresh: async (ownerId: string) =>
            new DesktopAgentConnection(await input.resolveConfig!(ownerId), input.store)
        }
      : {}),
    runDescription: `通过桌面 ${isNativeAcpProvider(provider) ? nativeAcpDefinitions[provider].name : provider === 'zcode' ? 'ZCode Protocol' : 'WorkBuddy ACP/A2A'} 委托任务，可在本会话任务目录读写文件、修改代码。文件修改经 KeeCo 审批，命令执行和越界权限拒绝；本机模式由原应用读取自己的登录与模型；明确关联的原生会话使用原运行时上下文，不自动共享 KeeCo 的其他记忆。`,
    reconcileDescription:
      '检查本会话未知任务记录，不重试；已退出的外部进程不能核对其内存中的任务终态。'
  });
}

export function createAi4sCordisPlugin(
  input: SharedPluginInput & {
    config: Ai4sConnectionConfig;
    service: Ai4sServiceSpec;
    resolveConfig?: (accountId: string) => Promise<Ai4sConnectionConfig>;
  }
): Plugin.Object {
  const spec = input.service;
  return createConnectionPlugin({
    ...input,
    provider: spec.name,
    service: spec.cordisServiceKey,
    name: `keeco-ai4s-${spec.agentName}-connection`,
    capabilities: {
      run: `external.${spec.provider}.run`,
      status: `external.${spec.provider}.status`,
      reconcile: `external.${spec.provider}.reconcile`
    },
    create: () =>
      new Ai4sConnection(input.config, input.store.forProvider(spec.provider)),
    ...(input.resolveConfig
      ? {
          refresh: async (accountId: string) =>
            new Ai4sConnection(
              await input.resolveConfig!(accountId),
              input.store.forProvider(spec.provider)
            )
        }
      : {}),
    runDescription: `AI4S 算法服务（${spec.name}）：输入为任务 JSON 透传，输出为算法结果；推理为本地纯算法（external-private），不自动共享记忆。`,
    reconcileDescription:
      '核对本会话未知任务；不重发、不重新执行，无法确认的终态保留未知。'
  });
}

function createConnectionPlugin(
  input: SharedPluginInput & {
    config: { timeoutMs: number };
    provider: string;
    service:
      | 'deepseekHarnessConnection'
      | 'openClawConnection'
      | 'hermesAgentConnection'
      | 'cursorConnection'
      | 'codexConnection'
      | 'claudeConnection'
      | 'openCodeConnection'
      | 'zcodeConnection'
      | 'workbuddyConnection'
      | 'ai4sLaserHealthMonitorConnection'
      | 'ai4sSteelFaultDiagnosisConnection'
      | 'ai4sMultiagentVerificationConnection'
      | 'ai4sMarketRegulationConnection'
      | 'ai4sEquityValuationConnection'
      | 'ai4sSpaceDataQualityConnection'
      | 'ai4sCapacitySchedulingConnection'
      | 'ai4sImpellerProcessConnection'
      | 'ai4sKaryotypeConnection';
    name: string;
    capabilities: { run: string; status: string; reconcile: string };
    create():
      | CodexConnection
      | ClaudeConnection
      | OpenCodeConnection
      | DesktopAgentConnection
      | Ai4sConnection;
    refresh?: (
      ownerId: string
    ) => Promise<
      CodexConnection | ClaudeConnection | OpenCodeConnection | DesktopAgentConnection | Ai4sConnection
    >;
    runDescription: string;
    reconcileDescription: string;
  }
): Plugin.Object {
  return {
    name: input.name,
    provide: [input.service],
    apply(ctx: Context) {
      const connection = input.create();
      let closed = false;
      const active = new Set<typeof connection>();
      ctx.effect(() => async () => {
        closed = true;
        await Promise.all([connection.close(), ...[...active].map((item) => item.close())]);
      });
      const use = async <T>(
        ownerId: string,
        work: (current: typeof connection) => Promise<T>
      ): Promise<T> => {
        if (closed) throw new Error('external_agent_plugin_closed');
        const current = input.refresh ? await input.refresh(ownerId) : connection;
        if (closed) {
          await current.close();
          throw new Error('external_agent_plugin_closed');
        }
        active.add(current);
        try {
          return await work(current);
        } finally {
          active.delete(current);
          if (input.refresh) await current.close();
        }
      };
      const authorize = async (
        run: RunRecord,
        capability: string,
        args: Record<string, unknown>,
        callId: string
      ) => {
        const current = await input.runs.getRun(run.id);
        if (
          !current?.binding ||
          current.status !== 'running' ||
          current.tenantId !== run.tenantId ||
          current.workspaceId !== run.workspaceId ||
          current.binding.closureDigest !== run.binding?.closureDigest ||
          current.input.sessionContext?.sessionId !== run.input.sessionContext?.sessionId ||
          !current.binding.tools.some(
            (tool) => tool.capability === capability && tool.capabilityVersion === '1.0.0'
          ) ||
          !(await input.runs.revalidateSessionRun?.(current.id))?.ok
        )
          throw new Error('external_agent_authorization_revoked');
        const selected = current.input.sessionContext?.externalAgent;
        if (
          selected &&
          (capability !== `external.${selected}.run` || args.prompt !== current.input.prompt)
        )
          throw new Error('external_agent_selection_mismatch');
        return input.authority.authorize(current, capability, args, callId);
      };
      const tools: BuiltinToolContribution[] = [
        {
          id: input.capabilities.reconcile,
          description: input.reconcileDescription,
          schema: z.strictObject({}),
          sideEffect: 'idempotent',
          display: { provider: input.provider, operation: '核对任务状态' },
          async run(args, run, signal, dispatch) {
            const context = sessionToolContext(run, dispatch);
            const ownerId = await authorize(
              run,
              input.capabilities.reconcile,
              args,
              context.callId
            );
            return use(ownerId, (connection) =>
              connection.reconcile({
                ownerId,
                sessionId: context.sessionId,
                runId: run.id,
                executionScope: { tenantId: run.tenantId, workspaceId: run.workspaceId },
                callId: context.callId,
                signal: signal ?? new AbortController().signal,
                async authorize() {
                  if (
                    (await authorize(run, input.capabilities.reconcile, args, context.callId)) !==
                    ownerId
                  )
                    throw new Error('external_agent_account_changed');
                }
              })
            );
          }
        },
        {
          id: input.capabilities.status,
          description: `检查桌面 ${input.provider} 连接的安装状态和控制范围，不启动任务、不读取外部历史或凭据。`,
          schema: z.strictObject({}),
          sideEffect: 'none',
          display: { provider: input.provider, operation: '检查连接' },
          async run(args, run, _signal, dispatch) {
            const context = sessionToolContext(run, dispatch);
            const ownerId = await authorize(run, input.capabilities.status, args, context.callId);
            const result = await use(ownerId, (connection) => connection.status(ownerId));
            return { modelContentPolicy: EXTERNAL_AGENT_MODEL_CONTENT_POLICY, ...result };
          }
        },
        {
          id: input.capabilities.run,
          description: `${input.runDescription} ${['deepseek-harness', 'openclaw', 'hermes-agent'].includes(input.provider) ? '模型来源由用户选择；使用 KeeCo 模型时经统一网关与资源授权。' : EXTERNAL_AGENT_DLP_NOTICE}`,
          schema: z.strictObject({ prompt: z.string().trim().min(1).max(32_768) }),
          sideEffect: 'external-unknown',
          executionTimeoutMs: input.config.timeoutMs + 20_000,
          display: { provider: input.provider, operation: '委托任务' },
          async run(args, run, signal, dispatch) {
            const context = sessionToolContext(run, dispatch);
            const ownerId = await authorize(run, input.capabilities.run, args, context.callId);
            const result = await use(ownerId, async (connection) => {
              const selectedProvider = run.input.sessionContext?.externalAgent;
              const project =
                (connection instanceof DesktopAgentConnection ||
                  connection instanceof CodexConnection) &&
                (selectedProvider === 'codex' ||
                  selectedProvider === 'zcode' ||
                  selectedProvider === 'workbuddy' ||
                  (selectedProvider && isNativeAcpProvider(selectedProvider)))
                  ? await input.authority.projectAccess?.(run, selectedProvider)
                  : undefined;
              if (run.input.sessionContext?.externalProjectGrantId && !project)
                throw new Error('project_grant_unavailable');
              const nativeSessionRef = await input.authority.nativeSession?.(
                run,
                selectedProvider ?? '',
                project
              );
              const reauthorize = async () => {
                if (
                  (await authorize(run, input.capabilities.run, args, context.callId)) !== ownerId
                )
                  throw new Error('external_agent_account_changed');
              };
              return connection.run({
                ...((connection instanceof CodexConnection ||
                  connection instanceof ClaudeConnection) &&
                input.authority.memory
                  ? {
                      memory: input.authority.memory(
                        run,
                        connection instanceof CodexConnection ? 'codex' : 'claude-code',
                        ownerId,
                        reauthorize
                      )
                    }
                  : {}),
                ...(input.authority.present
                  ? {
                      present: (activity: import('./store.js').StoredExternalActivity) =>
                        input.authority.present!(run, activity)
                    }
                  : {}),
                ...(connection instanceof DesktopAgentConnection && input.authority.modelAccess
                  ? {
                      modelAccess: (identifier: string) =>
                        input.authority.modelAccess!(run, identifier)
                    }
                  : {}),
                ...(nativeSessionRef ? { nativeSessionRef } : {}),
                ...(project ? { project } : {}),
                ownerId,
                sessionId: context.sessionId,
                runId: run.id,
                executionScope: { tenantId: run.tenantId, workspaceId: run.workspaceId },
                callId: run.input.sessionContext?.externalAgent
                  ? `selected:${run.id}`
                  : context.callId,
                prompt: String(args.prompt),
                signal: signal ?? new AbortController().signal,
                ...((connection instanceof DesktopAgentConnection ||
                  connection instanceof CodexConnection) &&
                input.authority.approveFile
                  ? {
                      approveFile: (request: ExternalFileApproval, active: AbortSignal) =>
                        input.authority.approveFile!(run, request, active)
                    }
                  : {}),
                authorize: reauthorize
              });
            });
            return { modelContentPolicy: EXTERNAL_AGENT_MODEL_CONTENT_POLICY, ...result };
          }
        }
      ];
      ctx.provide(input.service, { connection, tools: ownBuiltinTools(ctx, tools) });
    }
  };
}
