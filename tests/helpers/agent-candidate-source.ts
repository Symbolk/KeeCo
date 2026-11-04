import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  NativeAgentBuildService,
  ConstructionService,
  AgentLifecycleService,
  AgentAdmissionService,
  CandidateConfigurationService,
  candidateWithSource,
  authorityDigest,
  readCandidateSourceChain,
  type AgentPlatformStore
} from '@keeco/agent-platform';
import { seedAgentSource } from './agent-source-evidence.js';

export function candidateSourceContract(make: () => Promise<AgentPlatformStore>) {
  it('pins the original draft source with the native candidate', async () => {
    const store = await make();
    const { scope, agent } = await seedAgentSource(store);
    const draft = (await store.getDraft(scope.tenantId, agent.id))!;
    const builder = new NativeAgentBuildService(store, async () => true);
    const { candidate } = await builder.build(scope, {
      agentId: agent.id,
      expectedDraftVersion: draft.version
    });
    expect(candidate).toMatchObject({
      sourceEvidence: {
        schemaVersion: 1,
        draftId: draft.id,
        draftVersion: draft.version,
        draftDigest: draft.digest,
        source: draft.sourceEvidence
      }
    });
    expect(await store.getCandidate(scope.tenantId, candidate.id)).toEqual(candidate);
    const chain = await readCandidateSourceChain(store, scope.tenantId, candidate.id);
    expect(chain.evidence).toEqual(candidate.sourceEvidence);
    expect(chain.creation?.id).toBe(draft.sourceEvidence?.creation?.id);
    await expect(readCandidateSourceChain(store, newEntityId(), candidate.id)).rejects.toThrow();
    const replay = await builder.build(scope, {
      agentId: agent.id,
      expectedDraftVersion: draft.version
    });
    expect(replay.replayed).toBe(true);
    expect(replay.candidate).toEqual(candidate);
  });

  it('does not reuse a candidate when identical bytes acquire different known upstream sources', async () => {
    const store = await make();
    const { scope, agent } = await seedAgentSource(store);
    const draft = (await store.getDraft(scope.tenantId, agent.id))!;
    const builder = new NativeAgentBuildService(store, async () => true);
    const first = await builder.build(scope, {
      agentId: agent.id,
      expectedDraftVersion: draft.version
    });
    const service = new ConstructionService(store, { coordinator: { dispatch() {} } });
    const { run } = await service.startConstruction(scope, {
      agentId: agent.id,
      expectedDraftVersion: draft.version,
      idempotencyKey: 'same-bytes-upstream',
      source: {
        kind: 'template',
        version: 'template/v1',
        template: { revisionDigest: `sha256:${'e'.repeat(64)}`, spec: draft.spec }
      }
    });
    await service.executeConstruction(scope.tenantId, run.id);
    const imported = (await store.getDraft(scope.tenantId, agent.id))!;
    const second = await builder.build(scope, {
      agentId: agent.id,
      expectedDraftVersion: imported.version
    });
    expect(second.artifact.artifactDigest).toBe(first.artifact.artifactDigest);
    expect(second.candidate.id).not.toBe(first.candidate.id);
    expect(second.candidate.sourceEvidence?.source?.constructions[0]?.runId).toBe(run.id);
    expect(await store.getCandidate(scope.tenantId, first.candidate.id)).toEqual(first.candidate);
    expect(
      (await readCandidateSourceChain(store, scope.tenantId, second.candidate.id)).evidence?.source
        ?.constructions
    ).toHaveLength(1);
  });

  it('rejects fabricated evidence, low-level proof injection and stale draft commits', async () => {
    const store = await make();
    const { scope, agent, author } = await seedAgentSource(store);
    const lifecycle = new AgentLifecycleService(store);
    const { candidate } = await lifecycle.createCandidate({
      tenantId: scope.tenantId,
      agentId: agent.id,
      actor: scope.userId,
      requiredSuites: ['workflow-static']
    });
    const draft = (await store.getDraft(scope.tenantId, agent.id))!;
    const proposed = { ...candidate, id: newEntityId() };
    await expect(Promise.resolve().then(() => store.insertCandidate(proposed))).rejects.toThrow();
    await expect(
      Promise.resolve().then(() =>
        store.insertCandidate(
          {
            ...proposed,
            sourceEvidence: { ...candidate.sourceEvidence!, draftVersion: draft.version + 1 }
          },
          draft.version
        )
      )
    ).rejects.toThrow();
    await author.updateDraft({
      tenantId: scope.tenantId,
      agentId: agent.id,
      expectedVersion: draft.version,
      actor: scope.userId,
      spec: { ...draft.spec, instructions: { system: 'New current content' } }
    });
    await expect(
      Promise.resolve().then(() => store.insertCandidate(proposed, draft.version))
    ).rejects.toMatchObject({ code: 'agent_version_conflict' });
    const current = (await store.getDraft(scope.tenantId, agent.id))!;
    await expect(
      Promise.resolve().then(() =>
        store.insertCandidate(candidateWithSource(proposed, current), current.version)
      )
    ).rejects.toThrow();
    expect(await store.getCandidate(scope.tenantId, proposed.id)).toBeNull();
    expect(await store.getCandidate(scope.tenantId, candidate.id)).toEqual(candidate);
    await expect(
      Promise.resolve().then(() => store.insertCandidate(candidate, current.version))
    ).rejects.toThrow();
  });

  it('preserves missing evidence on historical candidate imports without upgrading them from the current draft', async () => {
    const store = await make();
    const { scope, agent } = await seedAgentSource(store);
    const lifecycle = new AgentLifecycleService(store);
    const { candidate } = await lifecycle.createCandidate({
      tenantId: scope.tenantId,
      agentId: agent.id,
      actor: scope.userId,
      requiredSuites: ['workflow-static']
    });
    const { sourceEvidence: _ignored, ...body } = candidate;
    const legacy = {
      ...body,
      id: newEntityId(),
      candidateDigest: authorityDigest(body.behaviorDigest)
    };
    await store.insertCandidate(legacy);
    expect((await store.getCandidate(scope.tenantId, legacy.id))?.sourceEvidence).toBeUndefined();
    const replay = await lifecycle.createCandidate({
      tenantId: scope.tenantId,
      agentId: agent.id,
      actor: scope.userId,
      requiredSuites: ['workflow-static']
    });
    expect(replay.candidate.id).toBe(candidate.id);
    expect(await store.getCandidate(scope.tenantId, legacy.id)).toEqual(legacy);
    expect(await readCandidateSourceChain(store, scope.tenantId, legacy.id)).toMatchObject({
      evidence: null,
      creation: null
    });
  });

  it('carries the immutable source through actual admission, release and installation after the draft changes', async () => {
    const store = await make();
    const { scope, agent, author } = await seedAgentSource(store);
    const builder = new NativeAgentBuildService(store, async () => true);
    const { candidate } = await builder.build(scope, {
      agentId: agent.id,
      expectedDraftVersion: 1
    });
    const admission = new AgentAdmissionService(
      store,
      new CandidateConfigurationService(store),
      async () => true
    );
    const result = await admission.requestAdmission(scope, {
      agentId: agent.id,
      candidateId: candidate.id
    });
    expect(result.decision.outcome).toBe('approved');
    const lifecycle = new AgentLifecycleService(store);
    const { release } = await lifecycle.publishRelease({
      tenantId: scope.tenantId,
      agentId: agent.id,
      revisionId: result.revision!.id,
      actor: scope.userId,
      channel: 'stable',
      audience: 'personal'
    });
    await lifecycle.install({
      tenantId: scope.tenantId,
      agentId: agent.id,
      releaseId: release.id,
      actor: scope.userId
    });
    const draft = (await store.getDraft(scope.tenantId, agent.id))!;
    await author.updateDraft({
      tenantId: scope.tenantId,
      agentId: agent.id,
      expectedVersion: draft.version,
      actor: scope.userId,
      spec: { ...draft.spec, instructions: { system: 'New draft, old installed source' } }
    });
    const resolved = await lifecycle.resolveInstalledConfig({
      tenantId: scope.tenantId,
      agentId: agent.id
    });
    expect(resolved.candidate.sourceEvidence).toEqual(candidate.sourceEvidence);
    expect(resolved.revision.revisionDigest).toBe(candidate.candidateDigest);
    expect(resolved.release.revisionDigest).toBe(candidate.candidateDigest);
    expect(resolved.installation.releaseId).toBe(release.id);
    await admission.revoke(scope, {
      agentId: agent.id,
      candidateId: candidate.id,
      decisionId: result.decision.id
    });
    await expect(
      lifecycle.resolveInstalledConfig({ tenantId: scope.tenantId, agentId: agent.id })
    ).rejects.toMatchObject({ code: 'agent_approval_revoked' });
    expect(await store.getCandidate(scope.tenantId, candidate.id)).toEqual(candidate);
  });
}
