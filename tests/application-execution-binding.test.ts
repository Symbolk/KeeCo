import { skillView, sha } from './execution-binding/fixtures.js';
import { describe, expect, it, vi } from 'vitest';
import { withAgentBindingUse } from '../packages/execution-plane/dist/agent-binding-use.js';
import { newEntityId } from '@keeco/ids';
import { appSessionSelectionSchema, type AppInvocationCapabilityReference } from '@keeco/contracts';
import {
  ExecutionBindingAuthority,
  buildExecutionBinding,
  invocationOf,
  isBindingIntact,
  executorSealFacts,
  type BoundTool,
  type ExecutionBinding,
  type ExecutionBindingAuthorityDeps,
  type ExecutionPrincipal,
  type ExecutionTarget
} from '@keeco/agent-runtime';

// Binding/authorization protocol tests only. Model metadata is never executed.
const principal: ExecutionPrincipal = {
  tenantId: newEntityId(),
  workspaceId: 'fixture',
  subject: { kind: 'user', id: newEntityId() },
  source: 'http-session',
  delegatedBy: null
};
const reference = (): AppInvocationCapabilityReference => ({
  kind: 'invocation',
  installationId: newEntityId(),
  versionId: newEntityId(),
  revisionId: newEntityId(),
  capabilityId: newEntityId(),
  componentKey: 'remote',
  controlRevision: 1
});
function fixture() {
  const pin = reference();
  const capability = {
    id: `app.${pin.capabilityId}`,
    version: '1',
    sideEffect: 'external-unknown' as const,
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      additionalProperties: false
    },
    run: async () => {
      throw new Error('protocol fixture must not execute');
    }
  };
  const tool: BoundTool = {
    capability: capability.id,
    capabilityVersion: '1',
    plugin: null,
    operations: ['search'],
    application: pin,
    applicationDisplay: {
      appId: newEntityId(),
      name: 'Knowledge',
      version: '1.0.0',
      capabilityTitle: 'Search'
    },
    ...executorSealFacts([], capability)
  };
  const target: ExecutionTarget = {
    id: 'fixture',
    kind: 'local-trusted',
    trusted: true,
    canExecute: (id) => id === capability.id,
    describeCapability: (id) => (id === capability.id ? capability : null),
    execute: async () => {
      throw new Error('no dispatch');
    }
  };
  let allowed = true,
    resolved: readonly BoundTool[] = [tool],
    resolvedCount = 0;
  const modelIdentity = {
    modelCatalogId: newEntityId(),
    routeId: newEntityId(),
    providerId: 'fixture',
    routeProtocol: 'openai.chat' as const,
    upstreamModelId: 'metadata-only',
    providerBaseUrl: 'https://fixture.invalid/v1'
  };
  const deps: ExecutionBindingAuthorityDeps = {
    account: { userById: async () => ({ status: 'active' }) },
    services: null,
    agents: null,
    skills: null,
    plugins: null,
    model: {
      defaultIdentifier: async () => 'metadata-only',
      resolveAuthorized: async () => modelIdentity
    },
    targets: [target],
    scope: { tenantId: principal.tenantId, workspaceId: principal.workspaceId },
    applications: {
      resolve: async () => {
        resolvedCount++;
        if (!allowed) throw new Error('denied');
        return resolved;
      },
      revalidate: async () => {
        if (!allowed) throw new Error('revoked');
      },
      withCommitGuard: async (_principal, _tools, work) => {
        if (!allowed) throw new Error('revoked');
        const result = await work();
        if (!allowed) throw new Error('revoked');
        return result;
      }
    }
  };
  const authority = new ExecutionBindingAuthority(deps);
  const selection = {
    installationId: pin.installationId,
    revisionId: pin.revisionId,
    capabilityIds: [pin.capabilityId]
  };
  const input = (existing: ExecutionBinding | null = null) => ({
    principal,
    scope: deps.scope,
    agent: null,
    existing,
    applications: [selection],
    submission: { idempotencyKey: 'app-selection', prompt: 'protocol only', tools: [] }
  });
  const resolve = async () => {
    const result = await authority.resolveForSubmission(input());
    if (!result.ok) throw new Error(result.reason + ': ' + result.message);
    return result.binding;
  };
  return {
    deps,
    authority,
    pin,
    tool,
    capability,
    selection,
    input,
    resolve,
    allow(value: boolean) {
      allowed = value;
    },
    resolveAs(value: readonly BoundTool[]) {
      resolved = value;
    },
    resolvedCount: () => resolvedCount
  };
}

describe('canonical application execution binding', () => {
  it('seals application instructions separately from tools and enforces their current owner at read and commit', async () => {
    const f = fixture();
    const pin = {
      application: f.pin,
      artifactDigest: sha('package'),
      entry: 'skills/review/SKILL.md',
      entryDigest: sha('instruction')
    };
    f.resolveAs([]);
    let allowed = true;
    const requireAllowed = async () => {
      if (!allowed) throw new Error('revoked');
    };
    Object.assign(f.deps.applications!, {
      resolveInstructions: async () => [pin],
      revalidateInstruction: requireAllowed,
      readInstruction: async () => {
        await requireAllowed();
        return {
          revisionId: f.pin.capabilityId,
          text: 'Review this document',
          sourceTrust: 'external' as const
        };
      },
      withInstructionCommitGuard: async (
        _who: unknown,
        _pins: unknown,
        task: () => Promise<unknown>
      ) => {
        await requireAllowed();
        return task();
      }
    });
    const binding = await f.resolve();
    expect(await f.authority.resolveForSubmission(f.input(binding))).toMatchObject({ ok: true });
    expect(binding.tools).toEqual([]);
    expect(binding.applicationInstructions).toEqual([pin]);
    expect(isBindingIntact(binding)).toBe(true);
    expect(await f.authority.instructionsFor(binding)).toMatchObject({
      ok: true,
      instructions: [{ text: 'Review this document' }]
    });
    allowed = false;
    expect(await f.authority.instructionsFor(binding)).toMatchObject({ ok: false });
    const effect = vi.fn(async () => undefined);
    await expect(f.authority.withBindingCommitGuard(binding, effect)).rejects.toThrow();
    expect(effect).not.toHaveBeenCalled();
  });
  it('requires host approval for mixed application instructions and retains only explicitly selected tools', async () => {
    const f = fixture();
    const instruction = {
      application: { ...f.pin, capabilityId: newEntityId(), componentKey: 'skill' },
      artifactDigest: sha('package'),
      entry: 'skills/review/SKILL.md',
      entryDigest: sha('review')
    };
    f.selection.capabilityIds.push(instruction.application.capabilityId);
    f.deps.applications!.resolveInstructions = async () => [instruction];
    f.deps.applications!.revalidateInstruction = async () => {};
    expect(await f.authority.resolveForSubmission(f.input())).toMatchObject({
      ok: false,
      reason: 'skill_selection_unauthorized'
    });
    const compose = vi.fn(async () => true);
    f.deps.applications!.canComposeInstructions = compose;
    const binding = await f.resolve();
    expect(compose).toHaveBeenCalledWith(principal, [instruction], [f.tool]);
    expect(binding.applicationInstructions).toEqual([instruction]);
    expect(binding.tools).toEqual([f.tool]);
    expect(isBindingIntact(binding)).toBe(true);
    f.deps.applications!.canComposeInstructions = async () => false;
    expect(await f.authority.resolveForSubmission(f.input())).toMatchObject({
      ok: false,
      reason: 'skill_selection_unauthorized'
    });
  });

  it('seals native provider execution with the owning application and refuses invented provider capabilities', async () => {
    const f = fixture();
    f.capability.id = 'external.codex.run';
    f.capability.version = '1.0.0';
    const native = {
      ...f.tool,
      capability: f.capability.id,
      capabilityVersion: '1.0.0',
      operations: ['external.codex.run'],
      applicationAgent: 'codex' as const,
      ...executorSealFacts([], f.capability)
    };
    f.resolveAs([native]);
    const binding = await f.resolve();
    expect(binding.tools).toEqual([native]);
    const selected = f.input();
    expect(
      await f.authority.resolveForSubmission({
        ...selected,
        submission: { ...selected.submission, tools: ['external.codex.run'] }
      })
    ).toMatchObject({ ok: true, binding: { tools: [native] } });
    expect(isBindingIntact(binding)).toBe(true);
    f.allow(false);
    expect(await f.authority.resolveForSubmission(f.input(binding))).toMatchObject({ ok: false });
    f.allow(true);
    f.resolveAs([{ ...native, applicationAgent: 'opencode' }]);
    await expect(f.resolve()).rejects.toThrow();
  });

  it('accepts only explicit revision/capability references in session selection', () => {
    const f = fixture();
    expect(appSessionSelectionSchema.parse(f.selection)).toEqual(f.selection);
    for (const invalid of [
      { ...f.selection, versionPolicy: 'installed-latest' },
      { ...f.selection, capabilityIds: [f.pin.capabilityId, f.pin.capabilityId] },
      { ...f.selection, capabilityIds: [] },
      { ...f.selection, installationId: 'example.name' },
      { ...f.selection, ownerId: principal.subject.id }
    ])
      expect(appSessionSelectionSchema.safeParse(invalid).success).toBe(false);
  });
  it('seals application identity and derives invocation only from the binding', async () => {
    const f = fixture();
    const binding = await f.resolve();
    expect(binding.tools).toEqual([f.tool]);
    expect(binding.tools[0]).not.toHaveProperty('applicationSources');
    const invocation = invocationOf(
      {
        run: {
          id: newEntityId(),
          binding,
          tenantId: principal.tenantId,
          workspaceId: principal.workspaceId
        },
        call: { id: newEntityId(), input: { application: reference() } },
        command: { capabilityId: f.tool.capability }
      },
      { id: newEntityId(), generation: 1 }
    );
    expect(invocation.tool?.application).toEqual(f.pin);
    expect(invocation.tool?.plugin).toBeNull();
    invocation.tool!.application!.controlRevision++;
    expect(binding.tools[0]?.application?.controlRevision).toBe(1);
    expect(isBindingIntact(binding)).toBe(true);
    const tampered = structuredClone(binding);
    tampered.tools[0]!.application!.capabilityId = newEntityId();
    expect(isBindingIntact(tampered)).toBe(false);
    const relabelled = structuredClone(binding);
    relabelled.tools[0]!.applicationDisplay!.name = 'Different application';
    expect(isBindingIntact(relabelled)).toBe(false);
    expect(invocation.tool).not.toHaveProperty('applicationDisplay');
  });
  it('cannot request an app capability as an unscoped free tool', async () => {
    const f = fixture();
    const input = f.input();
    expect(
      (
        await f.authority.resolveForSubmission({
          ...input,
          applications: [],
          submission: { ...input.submission, tools: [f.tool.capability] }
        })
      ).ok
    ).toBe(false);
    expect(f.resolvedCount()).toBe(0);
  });
  it('refuses missing owners, missing grants and missing execution targets', async () => {
    const f = fixture();
    const { applications: _applications, ...without } = f.deps;
    expect((await new ExecutionBindingAuthority(without).resolveForSubmission(f.input())).ok).toBe(
      false
    );
    f.allow(false);
    expect((await f.authority.resolveForSubmission(f.input())).ok).toBe(false);
    f.allow(true);
    expect(
      (
        await new ExecutionBindingAuthority({ ...f.deps, targets: [] }).resolveForSubmission(
          f.input()
        )
      ).ok
    ).toBe(false);
  });
  it('rejects substituted, missing, extra or duplicate capability resolutions', async () => {
    const f = fixture();
    for (const tools of [
      [],
      [f.tool, f.tool],
      [{ ...f.tool, application: { ...f.pin, revisionId: newEntityId() } }],
      [{ ...f.tool, schemaDigest: 'sha256:' + '0'.repeat(64) }]
    ]) {
      f.resolveAs(tools);
      expect((await f.authority.resolveForSubmission(f.input())).ok).toBe(false);
    }
    expect(
      (
        await f.authority.resolveForSubmission({
          ...f.input(),
          applications: [f.selection, f.selection]
        })
      ).ok
    ).toBe(false);
  });
  it('does not allow preparation leases or mixed source identities in a sealed tool', async () => {
    const f = fixture();
    const binding = await f.resolve();
    for (const tool of [
      { ...f.tool, operations: [] },
      { ...f.tool, applicationSources: [] },
      {
        ...f.tool,
        application: {
          ...f.pin,
          kind: 'preparation',
          leaseId: newEntityId(),
          runtimeId: newEntityId()
        }
      },
      { ...f.tool, application: { ...f.pin, capabilityId: newEntityId() } },
      {
        ...f.tool,
        cordis: {
          sourceNamespace: 'keeco',
          packageKey: 'test',
          version: '1',
          selectionOperations: []
        }
      }
    ])
      expect(() => buildExecutionBinding({ ...binding, tools: [tool as BoundTool] })).toThrow();
  });
  it('revalidates current grants on continuations without resolving a newer app', async () => {
    const f = fixture();
    const binding = await f.resolve();
    expect((await f.authority.resolveForSubmission(f.input(binding))).ok).toBe(true);
    f.allow(false);
    expect((await f.authority.resolveForSubmission(f.input(binding))).ok).toBe(false);
    expect(f.resolvedCount()).toBe(1);
    f.allow(true);
    expect(
      (
        await f.authority.resolveForSubmission({
          ...f.input(binding),
          applications: [{ ...f.selection, revisionId: newEntityId() }]
        })
      ).ok
    ).toBe(false);
    expect(f.resolvedCount()).toBe(1);
  });
  it('refuses target schema changes after application binding', async () => {
    const f = fixture();
    const binding = await f.resolve();
    f.capability.inputSchema.type = 'array';
    expect((await f.authority.resolveForSubmission(f.input(binding))).ok).toBe(false);
    expect(f.resolvedCount()).toBe(1);
  });
  it('does not bypass the external Skill restriction through app capability names', async () => {
    const f = fixture();
    const text = 'Untrusted instructions';
    const view = {
      ...skillView(),
      skillId: 'fixture-skill',
      sourceTrust: 'hub' as const,
      entryContentDigest: sha(text)
    };
    const authority = new ExecutionBindingAuthority({
      ...f.deps,
      skills: {
        getRevision: async () => view,
        getInstruction: async () => ({
          manifestDigest: view.manifestDigest!,
          entryContentDigest: sha(text),
          schemaVersion: 'skill-manifest.tlaic.io/v1',
          text,
          sourceTrust: 'hub'
        })
      }
    });
    const result = await authority.resolveForSubmission({
      ...f.input(),
      skills: [{ skillId: 'fixture-skill', revisionId: 'fixture-revision' }]
    });
    expect(result).toMatchObject({
      ok: false,
      reason: 'unknown_capability',
      message: 'External Skill content cannot acquire application execution capabilities'
    });
  });
  it('requires a canonical source guard at dispatch and preserves uncertain external outcomes', async () => {
    const f = fixture();
    const binding = await f.resolve();
    const action = vi.fn(async () => 'must not execute');
    await expect(
      withAgentBindingUse(binding, undefined, action, 'external-unknown', f.tool.capability)
    ).rejects.toThrow('application_source_commit_guard_unavailable');
    expect(action).not.toHaveBeenCalled();
    await expect(
      withAgentBindingUse(binding, undefined, async () => 'unrelated', 'none', 'model.generate')
    ).resolves.toBe('unrelated');
    await expect(
      withAgentBindingUse(
        binding,
        f.authority.withBindingCommitGuard.bind(f.authority),
        async (completed) => {
          completed();
          f.allow(false);
          return 'remote effect completed';
        },
        'external-unknown',
        f.tool.capability
      )
    ).rejects.toMatchObject({ code: 'EXTERNAL_UNKNOWN' });
  });
  it('requires the application commit owner and observes late revocation', async () => {
    const f = fixture();
    const binding = await f.resolve();
    const { applications: _applications, ...without } = f.deps;
    await expect(
      new ExecutionBindingAuthority(without).withBindingCommitGuard(binding, async () => 'no')
    ).rejects.toThrow('application_commit_guard_unavailable');
    await expect(
      f.authority.withBindingCommitGuard(binding, async () => {
        f.allow(false);
        return 'late';
      })
    ).rejects.toThrow('revoked');
  });
});
