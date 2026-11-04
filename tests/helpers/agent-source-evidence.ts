import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  AgentAuthoringService,
  ConstructionService,
  newConstructionInput,
  newConstructionRun,
  parseAgentSpec,
  type AgentPlatformStore
} from '@keeco/agent-platform';

export async function seedAgentSource(store: AgentPlatformStore) {
  const scope = { tenantId: newEntityId(), userId: newEntityId() };
  const author = new AgentAuthoringService(store);
  const { agent } = await author.createAgent(
    {
      tenantId: scope.tenantId,
      actor: scope.userId,
      name: 'Source history',
      spec: {
        apiVersion: 'agent.tlaic.io/v1alpha1',
        kind: 'Agent',
        metadata: { key: 'source-history', name: 'Source history' },
        instructions: { system: 'Help with the report.' },
        executionRequirements: {
          deploymentTarget: 'platform',
          networkPolicy: 'isolated',
          sandboxProvider: ''
        },
        graph: { nodes: [], controlEdges: [] },
        triggerContract: { triggers: [{ id: 'chat', kind: 'conversation' }] }
      }
    },
    {
      kind: 'account',
      accountId: scope.userId,
      scope,
      proof: { kind: 'session', sessionId: newEntityId() }
    }
  );
  return { scope, author, agent };
}

export function agentSourceContract(make: () => Promise<AgentPlatformStore>) {
  it('binds the original creation root to the draft in the same create transaction', async () => {
    const store = await make();
    const { scope, agent } = await seedAgentSource(store);
    const creation = (await store.getCreationEvidence(scope.tenantId, agent.id))!;
    const draft = (await store.getDraft(scope.tenantId, agent.id))!;
    expect(draft).toMatchObject({
      sourceEvidence: {
        schemaVersion: 1,
        tenantId: scope.tenantId,
        agentId: agent.id,
        draftId: draft.id,
        history: 'recorded',
        creation: { id: creation.id, contentDigest: creation.contentDigest },
        constructions: []
      }
    });
  });

  it('preserves history across edits and omitted fields, and rejects caller-supplied replacements', async () => {
    const store = await make();
    const { scope, agent, author } = await seedAgentSource(store);
    let draft = (await store.getDraft(scope.tenantId, agent.id))!;
    const original = draft.sourceEvidence;
    draft = await author.updateDraft({
      tenantId: scope.tenantId,
      agentId: agent.id,
      expectedVersion: draft.version,
      spec: { ...draft.spec, instructions: { system: 'Updated instructions' } },
      actor: scope.userId,
      avatarRef: null
    });
    expect(draft.sourceEvidence).toMatchObject({
      creation: original!.creation,
      constructions: original!.constructions,
      draftVersion: draft.version,
      draftDigest: draft.digest
    });
    const { sourceEvidence: _ignored, ...withoutEvidence } = draft;
    await store.saveDraft({ ...withoutEvidence, version: draft.version + 1 }, draft.version);
    draft = (await store.getDraft(scope.tenantId, agent.id))!;
    expect(draft.sourceEvidence).toMatchObject({
      creation: original!.creation,
      constructions: original!.constructions,
      draftVersion: draft.version,
      draftDigest: draft.digest
    });
    const forged = {
      ...draft,
      version: draft.version + 1,
      sourceEvidence: { ...draft.sourceEvidence!, creation: null }
    };
    await expect(
      Promise.resolve().then(() => store.saveDraft(forged, draft.version))
    ).rejects.toMatchObject({ code: 'agent_source_evidence_invalid' });
    const identity = (await store.getAgent(scope.tenantId, agent.id))!;
    await expect(
      Promise.resolve().then(() =>
        store.saveDraftWithAgent(
          forged,
          draft.version,
          { ...identity, version: identity.version + 1, avatarRef: 'changed' },
          identity.version
        )
      )
    ).rejects.toThrow();
    expect(await store.getAgent(scope.tenantId, agent.id)).toEqual(identity);
    expect(await store.getDraft(scope.tenantId, agent.id)).toEqual(draft);
  });

  it('retains actual imported inputs after edits and a later native construction', async () => {
    const store = await make();
    const { scope, agent, author } = await seedAgentSource(store);
    const construction = new ConstructionService(store, { coordinator: { dispatch() {} } });
    const actor = { tenantId: scope.tenantId, userId: scope.userId };
    const initial = (await store.getDraft(scope.tenantId, agent.id))!;
    const imported = parseAgentSpec({
      ...initial.spec,
      instructions: { system: 'Imported upstream instructions.' }
    });
    const { run } = await construction.startConstruction(actor, {
      agentId: agent.id,
      expectedDraftVersion: initial.version,
      idempotencyKey: 'template-import',
      source: {
        kind: 'template',
        version: 'template/v1',
        template: { revisionDigest: `sha256:${'a'.repeat(64)}`, spec: imported }
      }
    });
    await construction.executeConstruction(scope.tenantId, run.id);
    expect((await store.getConstructionRun(scope.tenantId, run.id))?.status).toBe('succeeded');
    const input = (await store.getConstructionInput(scope.tenantId, run.id))!;
    let draft = (await store.getDraft(scope.tenantId, agent.id))!;
    expect(draft.sourceEvidence).toMatchObject({
      history: 'recorded',
      creation: initial.sourceEvidence!.creation,
      constructions: [
        {
          runId: run.id,
          inputId: input.id,
          inputDigest: input.sourceDigest,
          kind: 'template',
          baseDraftVersion: initial.version,
          appliedDraftVersion: draft.version
        }
      ]
    });
    const source = draft.sourceEvidence;
    draft = await author.updateDraft({
      tenantId: scope.tenantId,
      agentId: agent.id,
      expectedVersion: draft.version,
      spec: { ...draft.spec, metadata: { ...draft.spec.metadata, name: 'Renamed' } },
      actor: scope.userId
    });
    const native = await construction.startConstruction(actor, {
      agentId: agent.id,
      expectedDraftVersion: draft.version,
      idempotencyKey: 'native-after-import',
      source: { kind: 'native', version: 'native/v1', native: {} }
    });
    await construction.executeConstruction(scope.tenantId, native.run.id);
    expect((await store.getConstructionRun(scope.tenantId, native.run.id))?.status).toBe(
      'succeeded'
    );
    const nativeDraft = (await store.getDraft(scope.tenantId, agent.id))!;
    expect(nativeDraft.sourceEvidence).toMatchObject({
      creation: source!.creation,
      constructions: source!.constructions,
      draftVersion: nativeDraft.version,
      draftDigest: nativeDraft.digest
    });
    await expect(
      Promise.resolve().then(() =>
        store.insertConstructionInput({ ...input, sourceDigest: `sha256:${'b'.repeat(64)}` })
      )
    ).rejects.toThrow();
    expect(await store.getConstructionInput(scope.tenantId, run.id)).toEqual(input);
  });

  it('rejects stale, cancelled and cross-agent construction contexts before changing the draft', async () => {
    const store = await make();
    const { scope, agent } = await seedAgentSource(store);
    const draft = (await store.getDraft(scope.tenantId, agent.id))!;
    const run = {
      ...newConstructionRun(newEntityId(), scope.tenantId, agent.id, scope.userId, new Date()),
      status: 'validating' as const,
      fenceToken: 2
    };
    const input = newConstructionInput(
      newEntityId(),
      run,
      draft.version,
      {
        kind: 'template',
        version: 'template/v1',
        template: { revisionDigest: `sha256:${'c'.repeat(64)}`, spec: draft.spec }
      },
      scope.userId,
      new Date()
    );
    await store.insertConstructionRun(run);
    await store.insertConstructionInput(input);
    const next = { ...draft, version: draft.version + 1 };
    await expect(
      Promise.resolve().then(() =>
        store.saveDraft(next, draft.version, { runId: run.id, fenceToken: 1 })
      )
    ).rejects.toThrow();
    await expect(
      Promise.resolve().then(() =>
        store.saveDraft(next, draft.version, { runId: newEntityId(), fenceToken: 2 })
      )
    ).rejects.toThrow();
    const other = await seedAgentSource(store);
    const otherDraft = (await store.getDraft(other.scope.tenantId, other.agent.id))!;
    await expect(
      Promise.resolve().then(() =>
        store.saveDraft({ ...otherDraft, version: otherDraft.version + 1 }, otherDraft.version, {
          runId: run.id,
          fenceToken: 2
        })
      )
    ).rejects.toThrow();
    await store.completeConstructionRun({
      tenantId: scope.tenantId,
      runId: run.id,
      fenceToken: 2,
      status: 'cancelled',
      now: new Date()
    });
    await expect(
      Promise.resolve().then(() =>
        store.saveDraft(next, draft.version, { runId: run.id, fenceToken: 2 })
      )
    ).rejects.toThrow();
    expect(await store.getDraft(scope.tenantId, agent.id)).toEqual(draft);
  });

  it('does not infer ownership from an unproven creator string', async () => {
    const store = await make();
    const { agent } = await new AgentAuthoringService(store).createAgent({
      tenantId: newEntityId(),
      name: 'Unproven',
      actor: 'self-reported-author'
    });
    const draft = (await store.getDraft(agent.tenantId, agent.id))!;
    expect(draft.sourceEvidence?.creation).toBeNull();
    expect(await store.getCreationEvidence(agent.tenantId, agent.id)).toBeNull();
  });
}
