import { describe, expect, it } from 'vitest';
import { compileGraphPlan } from '@keeco/agent-runtime/graph';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  EchoModelAdapter,
  ExecutionBindingAuthority,
  ModelAuthorityError,
  buildExecutionBinding,
  bindingClosureDigest,
  isBindingIntact,
  invocationOf,
  type ResolvedModelView,
  type ExecutionBinding
} from '@keeco/agent-runtime';
import {
  graphExecutionFixture,
  graphReleaseFixture,
  twoModelPlan,
  graphAgent,
  graphPrincipal
} from './helpers/graph-bound-fixture.js';

function fixture() {
  const plan = twoModelPlan();
  const models: ResolvedModelView[] = ['first', 'second'].map((id) => ({
    modelCatalogId: `catalog-${id}`,
    routeId: `route-${id}`,
    providerId: `provider-${id}`,
    routeProtocol: 'openai.chat',
    upstreamModelId: id,
    providerBaseUrl: `https://${id}.example.invalid/v1`
  }));
  const state = { release: graphReleaseFixture(plan, models), models, active: true, blocked: '' };
  const store = new InMemoryRunStore();
  const targets = [new LocalTrustedTarget(new EchoModelAdapter(), [])];
  const authority = new ExecutionBindingAuthority({
    scope: graphPrincipal,
    targets,
    account: {
      async userById() {
        return { status: state.active ? 'active' : 'disabled' };
      }
    },
    services: null,
    skills: null,
    plugins: null,
    agents: {
      async resolveInstalledRelease() {
        return state.release;
      }
    },
    model: {
      async defaultIdentifier() {
        throw new Error('Graph must never choose the user default');
      },
      async resolveAuthorized(_principal, _name, catalogId) {
        if (state.blocked === catalogId)
          throw new ModelAuthorityError('model_not_authorized', 'revoked');
        const model = state.models.find((row) => row.modelCatalogId === catalogId);
        if (!model) throw new ModelAuthorityError('model_unavailable', 'missing');
        return model;
      }
    }
  });
  const service = (graph = true) =>
    new AgentRunService({
      store,
      targets,
      authority: 'fixture',
      scope: graphPrincipal,
      resolver: authority,
      revalidator: authority,
      ...(graph ? { graph: graphExecutionFixture(plan) } : {})
    });
  const resolve = (existing: ExecutionBinding | null = null, modelPreference?: string) =>
    authority.resolveForSubmission({
      submission: {
        idempotencyKey: 'graph-bind',
        prompt: '"hello"',
        ...(modelPreference ? { modelPreference } : {})
      },
      principal: graphPrincipal,
      scope: graphPrincipal,
      agent: graphAgent,
      existing
    });
  return { plan, state, store, authority, service, resolve };
}

describe('graph execution binding authority', () => {
  it('orders case-sensitive dependency pins by code point independently of host locale', async () => {
    const f = fixture(),
      source = structuredClone(f.plan.definition);
    source.dependencyRequirements = source.dependencyRequirements.map((dep, index) => ({
      ...dep,
      id: index === 0 ? 'Z' : 'a'
    }));
    source.graph.nodes = source.graph.nodes.map((node) =>
      node.kind === 'ModelCall'
        ? { ...node, config: { modelCall: { modelDependencyId: node.id === 'first' ? 'Z' : 'a' } } }
        : node
    ) as typeof source.graph.nodes;
    const release = graphReleaseFixture(compileGraphPlan(source), f.state.models);
    f.state.release = {
      ...release,
      configuration: {
        ...release.configuration!,
        models: release.configuration!.models.map((pin, index) => ({
          ...pin,
          dependencyId: index === 0 ? 'Z' : 'a'
        }))
      }
    };
    const resolved = await f.resolve();
    if (!resolved.ok) throw new Error(resolved.message);
    expect(resolved.binding.graph?.models.map((pin) => pin.dependencyId)).toEqual(['Z', 'a']);
  });
  it('seals each exact dependency and selects node models despite identical model identifiers', async () => {
    const f = fixture();
    const resolved = await f.resolve();
    if (!resolved.ok) throw new Error(resolved.message);
    const binding = resolved.binding;
    expect(binding.schemaVersion).toBe('execution-binding/v2');
    expect(binding.compilerVersion).toBe('execution-binding-compiler/v2');
    expect(binding.model).toBeNull();
    expect(binding.graph?.models.map((pin) => pin.model.modelCatalogId)).toEqual([
      'catalog-first',
      'catalog-second'
    ]);
    expect(isBindingIntact(JSON.parse(JSON.stringify(binding)))).toBe(true);
    const submitted = await f
      .service()
      .submit(
        { idempotencyKey: 'execute-graph', prompt: '"hello"' },
        { principal: graphPrincipal, agent: graphAgent }
      );
    if (submitted.outcome !== 'created') throw new Error('Run refused');
    const claim = await f.store.claimDispatch({
      workerId: 'worker',
      leaseTtlMs: 1000,
      now: new Date()
    });
    expect(await f.authority.revalidateForDispatch(claim!)).toEqual({ ok: true });
    expect(invocationOf(claim!, claim!.attempt).modelCatalogId).toBe('catalog-first');
    for (const change of [
      { nodeId: 'unsealed' },
      { nodeId: 'second' },
      { attempt: 2 },
      { path: [{ nodeId: 'first', kind: 'iteration', key: '1' }] },
      { planDigest: `sha256:${'0'.repeat(64)}` }
    ]) {
      const forged = structuredClone(claim!);
      forged.call.input.graphRequest = { ...(forged.call.input.graphRequest as object), ...change };
      expect(await f.authority.revalidateForDispatch(forged)).toMatchObject({
        ok: false,
        reason: 'binding_digest_drift'
      });
      expect(() => invocationOf(forged, forged.attempt)).toThrow();
    }
    expect(
      isBindingIntact({
        ...binding,
        graph: { ...binding.graph!, planDigest: `sha256:${'0'.repeat(64)}` }
      })
    ).toBe(false);
  });

  it('does not reinterpret historical bindings or allow graphs to fall back to the legacy loop', async () => {
    const f = fixture(),
      graph = await f.resolve();
    if (!graph.ok) throw new Error(graph.message);
    const old = { ...graph.binding };
    delete old.graph;
    const legacy = buildExecutionBinding({ ...old, model: graph.binding.graph!.models[0]!.model });
    expect(Object.hasOwn(legacy, 'graph')).toBe(false);
    expect(legacy.schemaVersion).toBe('execution-binding/v1');
    expect(isBindingIntact(JSON.parse(JSON.stringify(legacy)))).toBe(true);
    const downgrade = { ...graph.binding, schemaVersion: 'execution-binding/v1' as const };
    const { closureDigest: priorDigest, ...unsigned } = downgrade;
    const resigned = { ...unsigned, closureDigest: bindingClosureDigest(unsigned) };
    expect(resigned.closureDigest).not.toBe(priorDigest);
    expect(isBindingIntact(resigned)).toBe(false);
    expect(
      await f
        .service(false)
        .submit(
          { idempotencyKey: 'no-graph-adapter', prompt: '"hello"' },
          { principal: graphPrincipal, agent: graphAgent }
        )
    ).toMatchObject({ outcome: 'refused', reason: 'missing_service' });
    const api = new AgentRunService({
      store: f.store,
      targets: [],
      scope: graphPrincipal,
      authority: 'fixture',
      graph: {
        ...graphExecutionFixture(f.plan),
        async load() {
          return null;
        }
      },
      resolver: f.authority
    });
    await expect(
      api.submit(
        { idempotencyKey: 'missing-artifact', prompt: '"hello"' },
        { principal: graphPrincipal, agent: graphAgent }
      )
    ).rejects.toThrow(/fall back/);
  });

  it('rejects a global default-model override at admission and inheritance', async () => {
    const f = fixture();
    expect(await f.resolve(null, 'same-name')).toMatchObject({ ok: false });
    const first = await f.resolve();
    if (!first.ok) throw new Error(first.message);
    expect(await f.resolve(first.binding, 'same-name')).toMatchObject({ ok: false });
  });

  it.each(['missing', 'duplicate', 'revision', 'plan', 'dependency'] as const)(
    'refuses %s publication closure instead of substituting defaults',
    async (change) => {
      const f = fixture();
      let release = structuredClone(f.state.release);
      if (change === 'missing')
        release = {
          ...release,
          configuration: {
            ...release.configuration!,
            models: release.configuration!.models.slice(0, 1)
          }
        };
      if (change === 'duplicate')
        release = {
          ...release,
          configuration: {
            ...release.configuration!,
            models: [release.configuration!.models[0]!, release.configuration!.models[0]!]
          }
        };
      if (change === 'revision')
        release = {
          ...release,
          configuration: {
            ...release.configuration!,
            models: release.configuration!.models.map((row) => ({
              ...row,
              revisionDigest: `sha256:${'0'.repeat(64)}`
            }))
          }
        };
      if (change === 'plan')
        release = {
          ...release,
          graph: {
            ...release.graph!,
            plan: { ...release.graph!.plan, digest: `sha256:${'0'.repeat(64)}` }
          }
        };
      if (change === 'dependency')
        release = { ...release, spec: { ...release.spec, dependencyRequirements: [] } };
      f.state.release = release;
      expect(await f.resolve()).toMatchObject({ ok: false });
    }
  );

  it.each(['model', 'route', 'member', 'artifact'] as const)(
    'rechecks %s facts on an inherited graph binding',
    async (change) => {
      const f = fixture(),
        first = await f.resolve();
      if (!first.ok) throw new Error(first.message);
      if (change === 'model') f.state.blocked = 'catalog-second';
      if (change === 'route')
        f.state.models[1] = { ...f.state.models[1]!, upstreamModelId: 'replacement' };
      if (change === 'member') f.state.active = false;
      if (change === 'artifact')
        f.state.release = {
          ...f.state.release,
          graph: { ...f.state.release.graph!, artifactRevisionDigest: `sha256:${'0'.repeat(64)}` }
        };
      expect(await f.resolve(first.binding)).toMatchObject({ ok: false });
    }
  );
});
