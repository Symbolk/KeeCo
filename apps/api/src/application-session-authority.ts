import {
  appSessionSelectionSchema,
  externalAgentProviderSchema,
  type AppOwner
} from '@keeco/contracts';
import { applicationCapabilityDeclaredForSession, type ApplicationService } from '@keeco/app-store';
import {
  executorSealFacts,
  executionValueDigest,
  type BoundTool,
  type BoundApplicationInstruction,
  type ExecutionBindingAuthorityDeps,
  type ExecutionPrincipal,
  type ToolCapability
} from '@keeco/agent-runtime';

export type ApplicationCapabilitySource = NonNullable<
  Awaited<ReturnType<ApplicationService['resolveCapability']>>
>;
type Port = NonNullable<ExecutionBindingAuthorityDeps['applications']>;

/** App source resolution for the existing Run binding authority. Permission
 * decisions remain with the injected resource owner; no connection is a grant. */
export class ApplicationSessionAuthority implements Port {
  constructor(
    private readonly options: {
      applications: ApplicationService;
      owner(principal: ExecutionPrincipal): Promise<AppOwner | null>;
      metadata?(source: ApplicationCapabilitySource): Omit<ToolCapability, 'run'>;
      instruction?(source: ApplicationCapabilitySource): Promise<{
        pin: BoundApplicationInstruction;
        text: string;
      }>;
      reference?(
        source: ApplicationCapabilitySource,
        path: string
      ): Promise<{ path: string; text: string; contentDigest: string; manifestDigest: string }>;
      authorize(
        principal: ExecutionPrincipal,
        source: ApplicationCapabilitySource
      ): Promise<boolean>;
    }
  ) {}

  private async source(
    principal: ExecutionPrincipal,
    installationId: string,
    revisionId: string,
    capabilityId: string
  ) {
    const owner = await this.options.owner(structuredClone(principal));
    if (!owner) throw new Error('application_owner_required');
    const source = await this.options.applications.resolveCapability(
      owner,
      installationId,
      revisionId,
      capabilityId
    );
    if (
      !source ||
      (source.capability.kind === 'instruction'
        ? !this.options.instruction
        : !['action', 'resource'].includes(source.capability.kind) ||
          !source.capability.inputSchema)
    )
      throw new Error('application_capability_unavailable');
    if (
      !applicationCapabilityDeclaredForSession(
        source.version.definition,
        source.capability,
        source.binding
      )
    )
      throw new Error('application_session_entrypoint_required');
    if (!(await this.options.authorize(structuredClone(principal), structuredClone(source))))
      throw new Error('application_permission_required');
    if (
      executionValueDigest(await this.options.owner(structuredClone(principal))) !==
      executionValueDigest(owner)
    )
      throw new Error('application_owner_changed');
    const current = await this.options.applications.resolveCapability(
      owner,
      installationId,
      revisionId,
      capabilityId
    );
    if (!current || executionValueDigest(current) !== executionValueDigest(source))
      throw new Error('application_selection_changed');
    return current;
  }

  /** Registration metadata; the actual driver supplies execution under the
   * original ledger dispatch. No executable placeholder is produced here. */
  static capability(
    source: ApplicationCapabilitySource,
    sideEffect: 'none' | 'idempotent' | 'external-unknown' = 'external-unknown'
  ): Omit<ToolCapability, 'run'> {
    if (!['action', 'resource'].includes(source.capability.kind) || !source.capability.inputSchema)
      throw new Error('application_capability_unavailable');
    return {
      id: `app.${source.capability.id}`,
      version: '1',
      description: `${source.version.definition.meta.name} / ${source.capability.title}: ${source.capability.description}`,
      display: {
        provider: source.version.definition.meta.name,
        operation: source.capability.title
      },
      sideEffect,
      inputSchema: source.capability.inputSchema
    };
  }
  private tool(source: ApplicationCapabilitySource): BoundTool {
    const capability =
      this.options.metadata?.(source) ?? ApplicationSessionAuthority.capability(source);
    const component = source.version.definition.components.find(
      (entry) => entry.key === source.binding.componentKey
    );
    return {
      capability: capability.id,
      capabilityVersion: capability.version,
      ...(component?.driver === 'agent-adapter'
        ? { applicationAgent: externalAgentProviderSchema.parse(component.adapter) }
        : {}),
      plugin: null,
      operations: [
        component?.driver === 'agent-adapter' ? capability.id : source.binding.exportName
      ],
      ...executorSealFacts([], capability),
      applicationDisplay: {
        appId: source.installation.appId,
        name: source.version.definition.meta.name,
        version: source.version.definition.version,
        capabilityTitle: source.capability.title
      },
      application: {
        kind: 'invocation',
        installationId: source.installation.id,
        versionId: source.version.id,
        componentKey: source.binding.componentKey,
        controlRevision: source.installation.controlRevision,
        revisionId: source.revision.id,
        capabilityId: source.capability.id
      }
    };
  }
  async resolve(principal: ExecutionPrincipal, input: Parameters<Port['resolve']>[1]) {
    principal = structuredClone(principal);
    if (input.length > 32) throw new Error('application_selection_limit');
    const selections = input.map((entry) => appSessionSelectionSchema.parse(entry));
    if (new Set(selections.map((entry) => entry.installationId)).size !== selections.length)
      throw new Error('duplicate_application_selection');
    const tools: BoundTool[] = [];
    for (const selection of selections)
      for (const id of selection.capabilityIds) {
        const source = await this.source(
          principal,
          selection.installationId,
          selection.revisionId,
          id
        );
        if (source.capability.kind !== 'instruction') tools.push(this.tool(source));
      }
    return tools;
  }
  async resolveInstructions(principal: ExecutionPrincipal, input: Parameters<Port['resolve']>[1]) {
    principal = structuredClone(principal);
    if (input.length > 32) throw new Error('application_selection_limit');
    const selections = input.map((entry) => appSessionSelectionSchema.parse(entry));
    if (new Set(selections.map((entry) => entry.installationId)).size !== selections.length)
      throw new Error('duplicate_application_selection');
    const result: BoundApplicationInstruction[] = [];
    for (const selection of selections)
      for (const id of selection.capabilityIds) {
        const source = await this.source(
          principal,
          selection.installationId,
          selection.revisionId,
          id
        );
        if (source.capability.kind === 'instruction')
          result.push((await this.options.instruction!(source)).pin);
      }
    return result;
  }
  private async instructionSource(principal: ExecutionPrincipal, pin: BoundApplicationInstruction) {
    const ref = pin.application;
    const source = await this.source(
      principal,
      ref.installationId,
      ref.revisionId,
      ref.capabilityId
    );
    if (!this.options.instruction) throw new Error('application_instruction_unavailable');
    const loaded = await this.options.instruction(source);
    if (executionValueDigest(loaded.pin) !== executionValueDigest(pin))
      throw new Error('application_instruction_changed');
    return { source, loaded };
  }
  async canComposeInstructions(
    principal: ExecutionPrincipal,
    instructions: readonly BoundApplicationInstruction[],
    tools: readonly BoundTool[]
  ): Promise<boolean> {
    const sameInstallation = (
      left: BoundApplicationInstruction['application'],
      right: NonNullable<BoundTool['application']>
    ) =>
      left.installationId === right.installationId &&
      left.versionId === right.versionId &&
      left.revisionId === right.revisionId &&
      left.controlRevision === right.controlRevision;
    // Source checks preserve current ownership, immutable bytes, entrypoints and grants.
    for (const pin of instructions) await this.instructionSource(principal, pin);
    for (const tool of tools) {
      if (
        !tool.application ||
        !instructions.some((pin) => sameInstallation(pin.application, tool.application!))
      )
        return false;
      const source = await this.match(principal, tool);
      if (
        source.version.definition.components.find(
          (entry) => entry.key === source.binding.componentKey
        )?.driver !== 'mcp'
      )
        return false;
    }
    return true;
  }
  async revalidateInstruction(principal: ExecutionPrincipal, pin: BoundApplicationInstruction) {
    await this.instructionSource(principal, pin);
  }
  async readInstruction(principal: ExecutionPrincipal, pin: BoundApplicationInstruction) {
    const { source } = await this.instructionSource(principal, pin);
    return this.options.applications.withUseCommitGuard(source, async () => {
      const { loaded } = await this.instructionSource(principal, pin);
      return {
        revisionId: pin.application.capabilityId,
        text: loaded.text,
        sourceTrust: 'external' as const
      };
    });
  }
  async readReference(
    principal: ExecutionPrincipal,
    pin: BoundApplicationInstruction,
    path: string
  ) {
    const { source } = await this.instructionSource(principal, pin);
    if (!this.options.reference) throw new Error('application_reference_unavailable');
    return this.options.applications.withUseCommitGuard(source, async () => {
      await this.instructionSource(principal, pin);
      return this.options.reference!(source, path);
    });
  }
  async withInstructionCommitGuard<T>(
    principal: ExecutionPrincipal,
    pins: readonly BoundApplicationInstruction[],
    task: () => Promise<T>
  ): Promise<T> {
    principal = structuredClone(principal);
    const expected = structuredClone(pins);
    const apply = async (index: number): Promise<T> => {
      const pin = expected[index];
      if (!pin) {
        for (const entry of expected) await this.revalidateInstruction(principal, entry);
        const result = await task();
        for (const entry of expected) await this.revalidateInstruction(principal, entry);
        return result;
      }
      const { source } = await this.instructionSource(principal, pin);
      return this.options.applications.withUseCommitGuard(source, () => apply(index + 1));
    };
    return apply(0);
  }
  async revalidate(principal: ExecutionPrincipal, tool: BoundTool) {
    await this.match(structuredClone(principal), structuredClone(tool));
  }
  /** Re-enter an already bound dispatch from a host callback. The returned
   * predicates still run inside every SQLite transaction; callers revalidate
   * external authority both before obtaining them and after consuming work. */
  async commitGuards(principal: ExecutionPrincipal, tools: readonly BoundTool[]) {
    const guards = [];
    for (const tool of tools) {
      const source = await this.match(structuredClone(principal), structuredClone(tool));
      guards.push(...(await this.options.applications.useCommitGuards(source)));
    }
    return guards;
  }
  private async match(principal: ExecutionPrincipal, tool: BoundTool) {
    const reference = tool.application;
    if (!reference) throw new Error('application_reference_required');
    const source = await this.source(
      principal,
      reference.installationId,
      reference.revisionId,
      reference.capabilityId
    );
    if (executionValueDigest(this.tool(source)) !== executionValueDigest(tool))
      throw new Error('application_binding_changed');
    return source;
  }
  async withCommitGuard<T>(
    principal: ExecutionPrincipal,
    tools: readonly BoundTool[],
    task: () => Promise<T>
  ): Promise<T> {
    principal = structuredClone(principal);
    const expected = structuredClone(tools);
    const sources: ApplicationCapabilitySource[] = [];
    for (const tool of expected) sources.push(await this.match(principal, tool));
    const apply = async (index: number): Promise<T> => {
      const source = sources[index];
      if (source)
        return this.options.applications.withUseCommitGuard(source, () => apply(index + 1));
      for (const tool of expected) await this.match(principal, tool);
      const result = await task();
      for (const tool of expected) await this.match(principal, tool);
      return result;
    };
    return apply(0);
  }
}
