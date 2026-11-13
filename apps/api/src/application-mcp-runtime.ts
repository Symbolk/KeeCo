import { externalAgentProviderSchema } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import {
  appInvocationReferenceSchema,
  applicationMcpEndpointSchema,
  applicationMcpOptionsSchema,
  appJsonSchemaSchema,
  type AppOwner,
  type AppConnection,
  type AppInvocationReference
} from '@keeco/contracts';
import {
  ApplicationError,
  importAgentPluginApplication,
  decodeAppPackageUpload,
  parseAppPackage,
  ApplicationPreparationError,
  type ApplicationService,
  type ApplicationComponentDriver,
  type ApplicationComponentHandle,
  type ApplicationConnectionAuthority
} from '@keeco/app-store';
import {
  McpClientRuntime,
  inspectMcpHttpEndpoint,
  McpBoundaryError,
  applicationMcpConfigurationSchema,
  digest,
  scopeOf,
  type ApplicationMcpApprovals,
  type ApplicationMcpApproval,
  type ApplicationMcpApprovalView,
  type ApplicationMcpConfiguration,
  type InvocationContext,
  type McpCall,
  type McpIntentStore,
  type McpProcessHost,
  type McpLimits,
  type McpTool
} from '@keeco/protocol-mcp';

type Prepared = Parameters<ApplicationComponentDriver['prepare']>[0];
type Live = {
  context: Prepared;
  connection: AppConnection;
  approval: ApplicationMcpApprovalView;
  runtime: McpClientRuntime;
  tools: McpTool[];
  catalog: McpTool[];
  stale: boolean;
  closed: boolean;
};
const view = (record: ApplicationMcpApproval): ApplicationMcpApprovalView => {
  const { sealedCredentials: _sealed, ...result } = record;
  return structuredClone(result);
};
const subject = (principal: InvocationContext['principal']) => ({
  tenantId: principal.tenantId,
  workspaceId: principal.workspaceId,
  subjectId: principal.subjectId,
  subjectKind: principal.subjectKind
});
const aad = (record: ApplicationMcpApprovalView) =>
  new TextEncoder().encode(
    JSON.stringify([
      record.id,
      record.owner,
      record.installationId,
      record.versionId,
      record.componentKey,
      record.artifactDigest,
      record.subject,
      record.revision,
      record.transport,
      record.profile,
      record.tools
    ])
  );
const keyOf = (installationId: string, componentKey: string) => `${installationId}:${componentKey}`;

/** Canonical App owner over the existing MCP protocol runtime. No standard-plugin projection. */
export class ApplicationMcpRuntime {
  private readonly live = new Map<string, Live>();
  private closed = false;
  constructor(
    private readonly options: {
      applications: ApplicationService;
      approvals: ApplicationMcpApprovals;
      intents: McpIntentStore;
      cipher: {
        seal(value: string, aad: Uint8Array): Promise<string>;
        unseal(value: string, aad: Uint8Array): Promise<string>;
      };
      /** Trusted current identity, never metadata from the YAML or request body. */
      principal(owner: AppOwner): Promise<InvocationContext['principal'] | null>;
      /** Existing Run/native dispatch and permission authority must attest every invocation. */
      authorizeInvocation?(input: {
        invocation: InvocationContext;
        reference: AppInvocationReference;
        toolName: string;
        signal: AbortSignal;
      }): Promise<boolean>;
      host?: McpProcessHost;
      executable?(id: string, isolationProfile: string): boolean;
      programs?(): { executableId: string; isolationProfile: string }[];
      /** Trusted, operator-registered application engines may borrow scoped host resources. */
      engineBridge?: {
        open(input: {
          executableId: string;
          installationId: string;
          invocation: InvocationContext;
          toolName: string;
          arguments: Record<string, unknown>;
          signal: AbortSignal;
          assertCurrent(): Promise<void>;
        }): Promise<{
          metadata: NonNullable<McpCall['hostMetadata']>;
          close(): void;
        } | null>;
      };
      limits?: Partial<McpLimits>;
      executableTimeoutMs?(id: string): number | undefined;
    }
  ) {}

  executionTimeoutMs(installationId: string, componentKey: string): number | undefined {
    const transport = this.live.get(keyOf(installationId, componentKey))?.approval.transport;
    return transport?.kind === 'stdio'
      ? this.options.executableTimeoutMs?.(transport.executableId)
      : undefined;
  }
  private async source(owner: AppOwner, installationId: string, componentKey: string) {
    if (this.closed) throw new ApplicationError('app_unavailable');
    const installation = await this.options.applications.installations.get(owner, installationId);
    if (!installation) throw new ApplicationError('app_not_found');
    if (installation.desiredState === 'uninstalled' || installation.desiredState === 'uninstalling')
      throw new ApplicationError('app_conflict');
    const version = await this.options.applications.catalog.getVersion(
      owner,
      installation.appId,
      installation.requestedVersionId
    );
    if (!version || version.revokedAt) throw new ApplicationError('app_revoked');
    const component = version.definition.components.find((entry) => entry.key === componentKey);
    if (component?.driver !== 'mcp') throw new ApplicationError('app_invalid');
    return { installation, version, component };
  }
  private async principal(owner: AppOwner) {
    const principal = await this.options.principal(owner);
    if (!principal) throw new ApplicationError('app_forbidden');
    return structuredClone(principal);
  }
  async configuration(owner: AppOwner, installationId: string, componentKey: string) {
    await this.source(owner, installationId, componentKey);
    const row = await this.options.approvals.find(owner, installationId, componentKey);
    return row ? view(row) : null;
  }
  async connectionOptions(owner: AppOwner, installationId: string, componentKey: string) {
    await this.source(owner, installationId, componentKey);
    await this.principal(owner);
    return applicationMcpOptionsSchema.parse({
      programs: (this.options.programs?.() ?? []).filter(
        (program) =>
          this.options.host &&
          this.options.executable?.(program.executableId, program.isolationProfile)
      )
    });
  }
  async inspectEndpoint(
    owner: AppOwner,
    installationId: string,
    componentKey: string,
    input: { url: string; expectedInstallationRevision: number }
  ) {
    const url = applicationMcpEndpointSchema.parse(input.url);
    const source = await this.source(owner, installationId, componentKey);
    if (source.installation.controlRevision !== input.expectedInstallationRevision)
      throw new ApplicationError('app_conflict');
    await this.principal(owner);
    const result = await inspectMcpHttpEndpoint(url);
    const current = await this.source(owner, installationId, componentKey);
    if (current.installation.controlRevision !== source.installation.controlRevision)
      throw new ApplicationError('app_conflict');
    await this.principal(owner);
    return result;
  }
  async configure(
    owner: AppOwner,
    installationId: string,
    componentKey: string,
    input: ApplicationMcpConfiguration,
    expectedSubject?: ApplicationMcpApprovalView['subject']
  ) {
    const command = applicationMcpConfigurationSchema.parse(input);
    const { installation, version, component } = await this.source(
      owner,
      installationId,
      componentKey
    );
    if (installation.controlRevision !== command.expectedInstallationRevision)
      throw new ApplicationError('app_conflict');
    if (
      command.transport.kind === 'stdio' &&
      (!this.options.host ||
        !this.options.executable?.(
          command.transport.executableId,
          command.transport.isolationProfile
        ))
    )
      throw new ApplicationError('app_unavailable');
    for (const [name, value] of Object.entries(command.credentials)) {
      if (
        command.transport.kind === 'http'
          ? !['authorization', 'x-api-key'].includes(name.toLowerCase()) || /[\r\n\0]/.test(value)
          : !/^[A-Za-z_][A-Za-z0-9_]{0,255}$/.test(name) || value.includes('\0')
      )
        throw new ApplicationError('app_invalid');
    }
    const principal = await this.principal(owner);
    if (expectedSubject && digest(expectedSubject) !== digest(subject(principal)))
      throw new ApplicationError('app_forbidden');
    const previous = await this.options.approvals.find(owner, installationId, componentKey);
    if ((previous?.revision ?? null) !== command.expectedRevision)
      throw new ApplicationError('app_conflict');
    const now = new Date().toISOString();
    const record: ApplicationMcpApproval = {
      id: previous?.id ?? newEntityId(),
      owner: structuredClone(owner),
      installationId,
      componentKey,
      versionId: version.id,
      connectionKey: component.connection,
      artifactDigest: version.artifactDigest,
      subject: subject(principal),
      revision: (previous?.revision ?? 0) + 1,
      status: 'approved',
      transport: command.transport,
      profile: command.profile,
      tools: command.tools,
      sealedCredentials: '',
      createdAt: previous?.createdAt ?? now,
      updatedAt: now
    };
    record.sealedCredentials = await this.options.cipher.seal(
      JSON.stringify(command.credentials),
      aad(view(record))
    );
    await this.options.applications.installations.withRecordCommitGuard(installation, async () => {
      if (digest(subject(await this.principal(owner))) !== digest(record.subject))
        throw new ApplicationError('app_forbidden');
      await this.options.approvals.save(record, command.expectedRevision);
    });
    return view(record);
  }
  async revoke(
    owner: AppOwner,
    installationId: string,
    componentKey: string,
    expectedRevision: number
  ) {
    const { installation } = await this.source(owner, installationId, componentKey);
    const previous = await this.options.approvals.find(owner, installationId, componentKey);
    if (!previous || previous.revision !== expectedRevision)
      throw new ApplicationError('app_conflict');
    await this.principal(owner);
    const next: ApplicationMcpApproval = {
      ...previous,
      revision: previous.revision + 1,
      status: 'revoked',
      updatedAt: new Date().toISOString()
    };
    await this.options.applications.installations.withRecordCommitGuard(installation, () =>
      this.options.approvals.save(next, expectedRevision)
    );
    const live = this.live.get(keyOf(installationId, componentKey));
    if (live) await this.release(live);
    return view(next);
  }

  async toolCatalog(owner: AppOwner, installationId: string, componentKey: string) {
    const { version } = await this.source(owner, installationId, componentKey);
    const live = this.live.get(keyOf(installationId, componentKey));
    if (!live) throw new ApplicationError('app_unavailable');
    await this.current(live);
    return live.catalog
      .filter((tool) =>
        version.definition.capabilities.some((cap) =>
          cap.kind === 'discovery'
            ? cap.component === componentKey &&
              (cap.exports.mode === 'discover' || cap.exports.names.includes(tool.name))
            : cap.implementation.component === componentKey &&
              cap.implementation.export === tool.name
        )
      )
      .map((tool) => ({ name: tool.name, description: tool.description ?? '' }));
  }

  async selectTools(
    owner: AppOwner,
    installationId: string,
    componentKey: string,
    expectedInstallationRevision: number,
    expectedRevision: number,
    tools: string[]
  ) {
    const catalog = await this.toolCatalog(owner, installationId, componentKey);
    if (tools.some((name) => !catalog.some((tool) => tool.name === name)))
      throw new ApplicationError('app_invalid');
    const { version } = await this.source(owner, installationId, componentKey);
    const required = version.definition.capabilities.flatMap((cap) =>
      cap.kind === 'discovery'
        ? cap.component === componentKey && cap.exports.mode === 'allowlist'
          ? cap.exports.names
          : []
        : cap.implementation.component === componentKey
          ? [cap.implementation.export]
          : []
    );
    if (required.some((name) => !tools.includes(name))) throw new ApplicationError('app_invalid');
    const previous = await this.options.approvals.find(owner, installationId, componentKey);
    if (!previous || previous.status !== 'approved' || previous.revision !== expectedRevision)
      throw new ApplicationError('app_conflict');
    const credentials = JSON.parse(
      await this.options.cipher.unseal(previous.sealedCredentials, aad(view(previous)))
    );
    return this.configure(
      owner,
      installationId,
      componentKey,
      {
        expectedInstallationRevision,
        expectedRevision,
        transport: previous.transport,
        profile: previous.profile,
        tools,
        credentials
      },
      previous.subject
    );
  }

  readonly authority: ApplicationConnectionAuthority = {
    inspect: async ({ installation, version, requirement, binding }) => {
      if (
        Object.keys(binding.configuration).length ||
        binding.authority.service !== 'keeco.mcp' ||
        requirement.adapter !== 'mcp'
      )
        return null;
      const row = await this.options.approvals.get(installation.owner, binding.authority.reference);
      if (
        !row ||
        row.installationId !== installation.id ||
        row.versionId !== version.id ||
        row.artifactDigest !== version.artifactDigest ||
        row.connectionKey !== requirement.key ||
        !version.definition.components.some(
          (component) =>
            component.key === row.componentKey &&
            component.driver === 'mcp' &&
            component.connection === requirement.key
        )
      )
        return null;
      const principal = await this.principal(installation.owner);
      if (digest(subject(principal)) !== digest(row.subject)) return null;
      return {
        state: row.status === 'approved' ? 'connected' : 'revoked',
        revision: String(row.revision)
      };
    }
  };
  readonly driver: ApplicationComponentDriver = { prepare: (context) => this.prepare(context) };

  private async current(live: Live) {
    if (this.closed || live.closed || live.stale || live.context.signal.aborted)
      throw new ApplicationError('app_unavailable');
    const { installation, version, component, lease } = live.context;
    const current = await this.options.applications.installations.inspectPreparation(
      installation.owner,
      lease
    );
    if (current.requestedVersionId !== version.id) throw new ApplicationError('app_conflict');
    const binding = (
      await this.options.applications.installations.connections.list(
        installation.owner,
        installation.id
      )
    ).find((entry) => entry.id === live.connection.id);
    if (!binding || digest(binding) !== digest(live.connection))
      throw new ApplicationError('app_conflict');
    const row = await this.options.approvals.get(installation.owner, live.approval.id);
    if (
      !row ||
      row.status !== 'approved' ||
      row.installationId !== installation.id ||
      row.connectionKey !== live.connection.key ||
      row.revision !== live.approval.revision ||
      row.versionId !== version.id ||
      row.componentKey !== component.key ||
      row.artifactDigest !== version.artifactDigest
    )
      throw new ApplicationError('app_forbidden');
    if (digest(subject(await this.principal(installation.owner))) !== digest(row.subject))
      throw new ApplicationError('app_forbidden');
    return { installation: current, approval: row };
  }
  private async prepare(input: Prepared): Promise<ApplicationComponentHandle> {
    const context: Prepared = {
      ...input,
      installation: structuredClone(input.installation),
      version: structuredClone(input.version),
      component: structuredClone(input.component),
      connections: structuredClone(input.connections),
      lease: structuredClone(input.lease)
    };
    if (this.closed || context.component.driver !== 'mcp')
      throw new ApplicationError('app_unavailable');
    const component = context.component;
    const connection = context.connections.find(
      (entry) => entry.key === component.connection && entry.adapter === 'mcp'
    );
    if (
      !connection ||
      connection.state !== 'connected' ||
      connection.authority.service !== 'keeco.mcp'
    )
      throw new ApplicationPreparationError({
        code: 'connection-required',
        message: '请配置并连接 MCP 服务后重试。'
      });
    const approval = await this.options.approvals.get(
      context.installation.owner,
      connection.authority.reference
    );
    if (
      !approval ||
      String(approval.revision) !== connection.authority.revision ||
      approval.componentKey !== component.key
    )
      throw new ApplicationError('app_forbidden');
    const key = keyOf(context.installation.id, component.key);
    if (this.live.has(key)) throw new ApplicationError('app_conflict');
    const principal = await this.principal(context.installation.owner);
    // This private invocation identifies a real preparation lease, never a user Run.
    // It can only initialize/list; call/recovery/input are refused below.
    const probe: InvocationContext = {
      runId: context.lease.id,
      callId: newEntityId(),
      attemptId: newEntityId(),
      generation: 1,
      bindingDigest: digest([context.lease.id, approval.id, approval.revision]),
      principal,
      modelIdentifier: null,
      modelCatalogId: null,
      modelSemanticDigest: null,
      agentReleaseId: null,
      tool: {
        capability: 'application.discover',
        capabilityVersion: '1',
        plugin: null,
        operations: [],
        application: {
          kind: 'preparation',
          installationId: context.installation.id,
          versionId: context.version.id,
          componentKey: component.key,
          controlRevision: context.installation.controlRevision,
          leaseId: context.lease.id,
          runtimeId: context.lease.runtimeId
        }
      }
    };
    const probeDigest = digest(probe);
    const authorize = async (
      invocation: InvocationContext,
      operation: string,
      signal: AbortSignal,
      toolName?: string
    ) => {
      signal.throwIfAborted();
      const { installation, approval: current } = await this.current(live);
      if (
        digest(scopeOf(invocation)) !==
        digest([
          current.subject.tenantId,
          current.subject.workspaceId,
          current.subject.subjectKind,
          current.subject.subjectId
        ])
      )
        return null;
      const parsed = appInvocationReferenceSchema.safeParse(invocation.tool?.application);
      if (!parsed.success || invocation.tool?.plugin) return null;
      const reference = parsed.data;
      if (
        reference.installationId !== installation.id ||
        reference.versionId !== context.version.id ||
        reference.componentKey !== component.key ||
        reference.controlRevision !== installation.controlRevision
      )
        return null;
      if (reference.kind === 'preparation') {
        if (!['connect', 'list'].includes(operation) || digest(invocation) !== probeDigest)
          return null;
      } else {
        if (
          !toolName ||
          !current.tools.includes(toolName) ||
          !invocation.tool?.operations.includes(toolName)
        )
          return null;
        const revision = await this.options.applications.installations.effectiveRevision(
          installation.owner,
          installation.id,
          context.lease.runtimeId
        );
        const binding = revision?.bindings.find(
          (entry) => entry.capabilityId === reference.capabilityId
        );
        if (
          revision?.id !== reference.revisionId ||
          binding?.componentKey !== component.key ||
          binding.exportName !== toolName
        )
          return null;
        if (
          !(await this.options.authorizeInvocation?.({
            invocation: structuredClone(invocation),
            reference,
            toolName,
            signal
          }))
        )
          return null;
        // Permission checks may await user or policy work. Revalidate the installation
        // lease and connection after that wait, immediately before releasing authority.
        await this.current(live);
      }
      return {
        id: connection.id,
        revision: digest([
          current.id,
          current.revision,
          context.lease.id,
          context.version.id,
          installation.controlRevision
        ]),
        installationId: installation.id,
        profile: current.profile,
        credentialRef: current.id,
        transport: current.transport
      };
    };
    const executableTimeoutMs =
      approval.transport.kind === 'stdio'
        ? this.options.executableTimeoutMs?.(approval.transport.executableId)
        : undefined;
    const runtime = new McpClientRuntime({
      store: this.options.intents,
      authority: {
        authorize: (input) => {
          if (input.connectionId !== connection.id) return Promise.resolve(null);
          // Transport-level connect checks retain the exact operation named in this Run invocation.
          const toolName =
            input.toolName ??
            (input.invocation.tool?.application?.kind === 'invocation'
              ? input.invocation.tool.operations[0]
              : undefined);
          return authorize(input.invocation, input.operation, input.signal, toolName);
        }
      },
      credentials: {
        resolve: async ({ invocation, signal, connection: approved }) => {
          const toolName =
            invocation.tool?.application?.kind === 'invocation'
              ? invocation.tool.operations[0]
              : undefined;
          const current = await authorize(invocation, 'connect', signal, toolName);
          if (!current || current.revision !== approved.revision)
            throw new McpBoundaryError('not_authorized');
          const { approval: row } = await this.current(live);
          const values = JSON.parse(
            await this.options.cipher.unseal(row.sealedCredentials, aad(view(row)))
          ) as Record<string, string>;
          return row.transport.kind === 'stdio'
            ? { headers: {}, environment: values, sensitiveValues: Object.values(values) }
            : { headers: values, sensitiveValues: Object.values(values) };
        }
      },
      ...(this.options.host ? { host: this.options.host } : {}),
      limits: {
        ...this.options.limits,
        ...(executableTimeoutMs !== undefined ? { timeoutMs: executableTimeoutMs } : {})
      }
    });
    const live: Live = {
      context,
      connection,
      approval: view(approval),
      runtime,
      tools: [],
      catalog: [],
      stale: false,
      closed: false
    };
    this.live.set(key, live);
    try {
      const observed = await runtime.listTools(probe, connection.id, context.signal);
      await this.current(live);
      live.catalog = observed;
      live.tools = observed.filter((tool) => approval.tools.includes(tool.name));
      const exports = live.tools.map((tool) => ({
        name: tool.name,
        kind: 'action' as const,
        title: tool.name.slice(0, 160),
        description: tool.description || `MCP 工具 ${tool.name}`,
        inputSchema: appJsonSchemaSchema.parse(tool.inputSchema),
        ...(tool.outputSchema
          ? { outputSchema: appJsonSchemaSchema.parse(tool.outputSchema) }
          : {}),
        availability: {
          state: 'authorization-required' as const,
          reason: '在会话中调用前需要授权。'
        }
      }));
      return {
        exports,
        verify: async () => {
          await this.current(live);
        },
        dispose: () => this.release(live)
      };
    } catch (error) {
      await this.release(live);
      if (error instanceof McpBoundaryError) {
        const messages: Record<string, string> = {
          http_transport_failure: 'MCP 服务连接中断，请检查服务器地址和网络后重试。',
          connect_failed: 'MCP 服务初始化失败或超时，请检查网络、服务认证和协议版本后重试。',
          version_mismatch: 'MCP 服务不支持当前协议版本，请在连接设置中选择匹配的版本。',
          network_not_approved: 'MCP 服务地址已变化，请重新检查地址并确认连接。',
          not_authorized: 'MCP 连接授权已失效，请重新配置并批准连接。'
        };
        throw new ApplicationPreparationError({
          code: 'component-unavailable',
          message: messages[error.code] ?? 'MCP 服务未能完成加载，请检查连接配置与服务状态后重试。'
        });
      }
      throw error;
    }
  }

  async call(input: Omit<McpCall, 'connectionId' | 'onCatalog'>) {
    const captured = structuredClone({
      invocation: input.invocation,
      toolName: input.toolName,
      arguments: input.arguments
    });
    const reference = appInvocationReferenceSchema.parse(captured.invocation.tool?.application);
    if (
      reference.kind !== 'invocation' ||
      captured.invocation.tool?.operations.length !== 1 ||
      captured.invocation.tool.operations[0] !== captured.toolName
    )
      throw new ApplicationError('app_forbidden');
    const live = this.live.get(keyOf(reference.installationId, reference.componentKey));
    if (!live) throw new ApplicationError('app_unavailable');
    await this.current(live);
    const signal = AbortSignal.any([live.context.signal, ...(input.signal ? [input.signal] : [])]);
    const bridge =
      live.approval.transport.kind === 'stdio' && this.options.engineBridge
        ? await this.options.engineBridge.open({
            ...captured,
            installationId: reference.installationId,
            executableId: live.approval.transport.executableId,
            signal,
            assertCurrent: async () => {
              signal.throwIfAborted();
              await this.current(live);
              if (
                !(await this.options.authorizeInvocation?.({
                  invocation: captured.invocation,
                  reference,
                  toolName: captured.toolName,
                  signal
                }))
              )
                throw new ApplicationError('app_forbidden');
            }
          })
        : null;
    try {
      return await live.runtime.call({
        ...captured,
        connectionId: live.connection.id,
        signal,
        ...(bridge ? { hostMetadata: bridge.metadata } : {}),
        ...(input.onProgress ? { onProgress: input.onProgress } : {}),
        onCatalog: async (tools) => {
          const current = await this.current(live);
          const selected = tools.filter((tool) => current.approval.tools.includes(tool.name));
          if (digest(selected) !== digest(live.tools)) {
            live.stale = true;
            throw new McpBoundaryError('application_catalog_changed');
          }
        }
      });
    } finally {
      bridge?.close();
    }
  }
  private async release(live: Live) {
    live.closed = true;
    await live.runtime.close();
    const key = keyOf(live.context.installation.id, live.context.component.key);
    if (this.live.get(key) === live) this.live.delete(key);
  }
  async close() {
    this.closed = true;
    const result = await Promise.allSettled(
      [...this.live.values()].map((live) => this.release(live))
    );
    const failures = result.filter(
      (item): item is PromiseRejectedResult => item.status === 'rejected'
    );
    if (failures.length)
      throw new AggregateError(
        failures.map((item) => item.reason),
        'MCP application cleanup failed'
      );
  }
}

/** Private declarative packages may contain MCP, read-only Agent Skills and registered agent adapters.
 * Skill assets are retained, never evaluated. Connections and calls retain their own grants. */
/** Shared personal-host preflight; format validity alone is not installability. */
export function declarativeApplicationIssues(
  definition: import('@keeco/contracts').AppDefinition
): string[] {
  const issues: string[] = [];
  if (definition.kind !== 'external') issues.push('本地导入仅接受外部应用；内置应用由宿主提供。');
  if (definition.dependencies.length) issues.push('当前宿主尚不支持安装带应用依赖的包。');
  for (const component of definition.components) {
    if (!['mcp', 'skill', 'agent-adapter'].includes(component.driver))
      issues.push(`组件 ${component.key} 使用的 ${component.driver} 尚不支持本地安装。`);
    if (
      component.driver === 'agent-adapter' &&
      (!externalAgentProviderSchema.safeParse(component.adapter).success ||
        component.adapter === 'kimi-work')
    )
      issues.push(
        `智能体适配器 ${component.adapter} 尚未接入应用安装；当前仅支持已配置的本机智能体。`
      );
  }
  return issues;
}

export async function admitDeclarativeApplicationVersion(
  applications: ApplicationService,
  owner: AppOwner,
  appId: string,
  versionId: string
) {
  const app = await applications.catalog.get(owner, appId);
  const version = await applications.catalog.getVersion(owner, appId, versionId);
  if (
    !app ||
    !version ||
    app.owner.kind !== owner.kind ||
    app.owner.id !== owner.id ||
    app.visibility !== 'owner' ||
    version.definition.kind !== 'external' ||
    version.revokedAt
  )
    throw new ApplicationError('app_forbidden');
  if (
    !version.definition.components.length ||
    declarativeApplicationIssues(version.definition).length
  )
    throw new ApplicationError('app_forbidden');
  const files = (await applications.readVersionPackage(owner, appId, versionId)).files;
  if (version.definition.origin) {
    const origin = version.definition.origin;
    if (origin.manifest !== 'upstream/plugin.json') throw new ApplicationError('app_forbidden');
    const imported = importAgentPluginApplication(
      {
        files: files
          .filter((file) => file.path.startsWith('upstream/'))
          .map((file) => ({ ...file, path: file.path.slice('upstream/'.length) }))
      },
      version.definition
    );
    if (
      parseAppPackage(decodeAppPackageUpload(imported.package)).artifactDigest !==
      version.artifactDigest
    )
      throw new ApplicationError('app_forbidden');
    return;
  }
  if (
    !version.definition.components.some((component) => component.driver === 'skill') &&
    (files.length !== 1 || files[0]?.path !== 'app.yaml')
  )
    throw new ApplicationError('app_forbidden');
}
