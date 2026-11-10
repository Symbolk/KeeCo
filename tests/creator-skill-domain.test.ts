import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { newEntityId } from '@keeco/ids';
import {
  InMemorySkillStore,
  SkillService,
  SkillPublicationService,
  type SkillPublicationRevision
} from '@keeco/skills';
import {
  CreatorRegistry,
  CreatorService,
  MemoryCreatorStore,
  creatorDigest,
  type CreatorActor,
  type CreatorJob,
  type CreatorTestEvidence
} from '@keeco/creator-runtime';
import { skillCreatorContribution } from '@keeco/skill-creator';
import { createCreatorSkillDomain } from '../packages/plugins/src/builtin/authoring/skill-creator/src/domain.js';
import { createCreatorMcpServer } from '@keeco/plugins/builtin/authoring';

function setup() {
  const actor: CreatorActor = {
    tenantId: newEntityId(),
    userId: newEntityId(),
    sessionId: newEntityId()
  };
  const skills = new SkillService(new InMemorySkillStore());
  const rows = new Map<string, SkillPublicationRevision>();
  const publications = new SkillPublicationService(skills, {
    async save(row) {
      rows.set(`${row.tenantId}:${row.revisionDigest}`, structuredClone(row));
    },
    async read(tenantId, digest) {
      return rows.get(`${tenantId}:${digest}`) ?? null;
    }
  });
  const registry = new CreatorRegistry();
  registry.register(skillCreatorContribution());
  const tests: CreatorTestEvidence[] = [];
  let authorized = true;
  const authorize = async (who: CreatorActor) => {
    if (
      !authorized ||
      who.tenantId !== actor.tenantId ||
      who.userId !== actor.userId ||
      who.sessionId !== actor.sessionId
    )
      throw new Error('not authorized');
  };
  const domain = createCreatorSkillDomain({
    skills,
    publications,
    authorize,
    validateExecution: authorize,
    async model() {
      return { identifier: 'fixture-model', revisionDigest: creatorDigest('fixture-model') };
    },
    async test({ candidate, examples }) {
      // Domain contract test. Browser acceptance supplies the real execution port.
      const evidence: CreatorTestEvidence = {
        id: newEntityId(),
        executionId: newEntityId(),
        candidateDigest: candidate.digest,
        examplesDigest: creatorDigest(examples),
        passed: true,
        results: examples.map((entry) => ({
          input: entry.input,
          output: '100%',
          passed: true,
          detail: 'fixture'
        }))
      };
      tests.push(evidence);
      return evidence;
    }
  });
  const service = new CreatorService({
    registry,
    store: new MemoryCreatorStore(),
    domains: { skill: domain, agent: domain },
    authorize
  });
  const input = {
    name: '销售分析',
    description: '计算销售增长率',
    instruction: '从已知数字计算增长率，不编造数据。',
    examples: [{ input: '本周 10，上周 5', expectation: '100%' }]
  };
  return {
    actor,
    skills,
    publications,
    registry,
    service,
    domain,
    tests,
    input,
    revoke: () => {
      authorized = false;
    }
  };
}

describe('Skill Creator domain and MCP integration', () => {
  it('retains candidate identity and draft recovery across trusted invocation changes', async () => {
    const f = setup();
    const modelOrigin: NonNullable<CreatorActor['modelOrigin']> = {
      runId: newEntityId(),
      sessionId: f.actor.sessionId,
      callId: newEntityId(),
      attemptId: newEntityId(),
      generation: 1,
      bindingDigest: 'retained',
      principal: {
        tenantId: f.actor.tenantId,
        workspaceId: newEntityId(),
        subjectId: f.actor.userId,
        subjectKind: 'user',
        source: 'automation'
      },
      modelIdentifier: null,
      modelCatalogId: null,
      modelSemanticDigest: null,
      agentReleaseId: null,
      tool: null
    };
    const original = { ...f.actor, modelOrigin };
    const resumed = {
      ...f.actor,
      modelOrigin: { ...modelOrigin, runId: newEntityId(), attemptId: newEntityId() }
    };
    const { examples: _examples, ...content } = f.input;
    const input = {
      actor: original,
      content,
      dependencies: [],
      operationKey: 'retained-draft'
    };
    const draft = await f.domain.save(input);
    expect(await f.domain.recoverDraft!({ ...input, actor: resumed })).toEqual(draft);
    expect(await f.domain.save({ ...input, actor: resumed })).toEqual(draft);
    const candidate = await f.domain.freeze({ actor: original, draft, dependencies: [] });
    expect((await f.domain.freeze({ actor: resumed, draft, dependencies: [] })).digest).toBe(
      candidate.digest
    );
    await expect(
      f.domain.validate({ actor: resumed, candidate, dependencies: [] })
    ).resolves.toBeUndefined();
    expect(candidate.snapshot['actor']).toEqual(f.actor);

    const job = await f.service.create(original, 'skill-creator', f.input, 'origin-change');
    const tested = await f.service.test(resumed, job.id, job.version);
    expect(tested.modelOrigin).toEqual(resumed.modelOrigin);
    // A UI/worker recovery has no new invocation and keeps the saved funding source.
    const recovered = await f.service.test(f.actor, job.id, tested.version);
    expect(recovered.modelOrigin).toEqual(resumed.modelOrigin);
    expect(recovered.artifacts[0]?.candidate?.digest).toBe(tested.artifacts[0]?.candidate?.digest);
  });

  it('freezes bounded reference snapshots in the tested and published Skill bytes', async () => {
    const f = setup();
    const references = [{ title: '口径说明', content: '销售增长率以不含税收入计算。' }];
    const authoringExecution = {
      tools: ['computer.open', 'computer.act'],
      maxToolCalls: 4,
      computerFixture: { text: '销售数据' }
    };
    const job = await f.service.create(
      f.actor,
      'skill-creator',
      { ...f.input, references, authoringExecution },
      'references'
    );
    const tested = await f.service.test(f.actor, job.id, job.version);
    const bytes = tested.artifacts[0]!.candidate!.snapshot['instruction'];
    expect(tested.artifacts[0]!.candidate!.snapshot['authoringExecution']).toEqual(
      authoringExecution
    );
    expect(bytes).toContain(JSON.stringify(references));
    const prepared = await f.service.prepare(f.actor, job.id, tested.version);
    const published = await f.service.decide(f.actor, {
      jobId: job.id,
      confirmationId: prepared.confirmation!.id,
      digest: prepared.confirmation!.digest,
      decision: 'publish',
      source: { kind: 'button', id: newEntityId() }
    });
    expect(
      (
        await f.skills.readInstruction(
          f.actor.tenantId,
          published.artifacts[0]!.publication!.revisionId
        )
      ).text
    ).toBe(bytes);
    expect(
      (
        await f.skills.getRevision(
          f.actor.tenantId,
          published.artifacts[0]!.publication!.revisionId
        )
      ).manifest
    ).toMatchObject({ authoringExecution });
    await expect(
      f.service.create(
        f.actor,
        'skill-creator',
        { ...f.input, references: [{ title: 'too large', content: 'x'.repeat(8001) }] },
        'oversized'
      )
    ).rejects.toThrow();
  });
  it('uses real Skill records and immutable publications, preserving exact candidate bytes', async () => {
    const f = setup();
    const draft = await f.service.create(f.actor, 'skill-creator', f.input, 'one');
    const reference = draft.artifacts[0]!.draft;
    expect(
      (await f.skills.getSkill(f.actor.tenantId, { id: reference.entityId })).latestRevisionId
    ).toBeNull();
    const tested = await f.service.test(f.actor, draft.id, draft.version);
    const prepared = await f.service.prepare(f.actor, draft.id, tested.version);
    expect(await f.skills.listRevisions(f.actor.tenantId, reference.entityId)).toHaveLength(0);
    const result = await f.service.decide(f.actor, {
      jobId: draft.id,
      confirmationId: prepared.confirmation!.id,
      digest: prepared.confirmation!.digest,
      decision: 'publish',
      source: { kind: 'button', id: newEntityId() }
    });
    expect(result.state).toBe('published');
    const publication = result.artifacts[0]!.publication!;
    expect((await f.publications.resolve(f.actor.tenantId, publication.digest)).revisionId).toBe(
      publication.revisionId
    );
    expect((await f.skills.readInstruction(f.actor.tenantId, publication.revisionId)).text).toBe(
      f.input.instruction
    );
    expect(await f.skills.listRevisions(f.actor.tenantId, reference.entityId)).toHaveLength(1);
  });

  it('blocks a reviewed candidate after an out-of-band draft edit', async () => {
    const f = setup();
    const job = await f.service.create(f.actor, 'skill-creator', f.input, 'one');
    const tested = await f.service.test(f.actor, job.id, job.version);
    const prepared = await f.service.prepare(f.actor, job.id, tested.version);
    const artifact = job.artifacts[0]!;
    const draft = (await f.skills.getDraft(
      f.actor.tenantId,
      artifact.draft.entityId,
      f.actor.userId
    ))!;
    await f.skills.putSessionDraft({
      ...draft,
      sessionId: f.actor.sessionId,
      expectedContentDigest: draft.contentDigest,
      content: 'modified after review'
    });
    await expect(
      f.service.decide(f.actor, {
        jobId: job.id,
        confirmationId: prepared.confirmation!.id,
        digest: prepared.confirmation!.digest,
        decision: 'publish',
        source: { kind: 'button', id: newEntityId() }
      })
    ).rejects.toThrow('creator_draft_changed');
    expect(await f.skills.listRevisions(f.actor.tenantId, artifact.draft.entityId)).toHaveLength(0);
  });

  it('serves actual MCP discovery and creation without granting model-side confirmation', async () => {
    const f = setup();
    const server = createCreatorMcpServer(
      {
        registry: f.registry,
        service: () => f.service,
        catalog: async () => ({ models: [], skills: [] })
      },
      'skill-creator',
      f.actor
    );
    const client = new Client({ name: 'creator-contract-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name)).toContain('skill_creator_create');
      expect(tools.tools.find((tool) => tool.name === 'skill_creator_create')?.title).toBe(
        '创建技能 · 保存草稿'
      );
      expect(tools.tools.some((tool) => /confirm|commit/.test(tool.name))).toBe(false);
      const result = await client.callTool({
        name: 'skill_creator_create',
        arguments: { requestKey: 'rpc', input: f.input }
      });
      expect(result.isError).not.toBe(true);
      const job = (result.structuredContent as unknown as { creation: CreatorJob }).creation;
      expect(job.state).toBe('draft');
      expect(
        await f.skills.listRevisions(f.actor.tenantId, job.artifacts[0]!.draft.entityId)
      ).toHaveLength(0);
      const forgery = await client.callTool({
        name: 'skill_creator_create',
        arguments: { requestKey: 'forged', input: { ...f.input, ownerUserId: 'other' } }
      });
      expect(forgery.isError).toBe(true);
      f.revoke();
      const denied = await client.callTool({
        name: 'skill_creator_read',
        arguments: { jobId: job.id }
      });
      expect(denied.isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

it('saves translation-only edits and validates the retained localized candidate', async () => {
  const f = setup();
  const { examples: _examples, ...base } = f.input;
  const original = {
    ...base,
    i18n: {
      defaultLocale: 'en',
      translations: { en: { name: 'Sales', description: 'Sales summary' }, fr: { name: 'Ventes' } }
    }
  };
  const draft = await f.domain.save({
    actor: f.actor,
    content: original,
    dependencies: [],
    operationKey: 'translated'
  });
  const edited = {
    ...original,
    i18n: {
      ...original.i18n,
      translations: {
        en: { ...original.i18n.translations.en, name: 'Updated sales' }
      }
    }
  };
  const saved = await f.domain.save({
    actor: f.actor,
    content: edited,
    previous: draft,
    dependencies: [],
    operationKey: 'translated-edit'
  });
  expect(saved.i18n).toEqual({
    ...edited.i18n,
    translations: { ...edited.i18n.translations, fr: original.i18n.translations.fr }
  });
  expect(saved.name).toBe(base.name);
  expect(saved.digest).not.toBe(draft.digest);
  const candidate = await f.domain.freeze({ actor: f.actor, draft: saved, dependencies: [] });
  await expect(
    f.domain.validateRetainedDraft!({
      actor: f.actor,
      candidate,
      content: edited,
      dependencies: []
    })
  ).resolves.toBeUndefined();
  await expect(
    f.domain.validateRetainedDraft!({
      actor: f.actor,
      candidate,
      content: original,
      dependencies: []
    })
  ).rejects.toThrow('creator_published_artifact_changed');
  const publication = await f.domain.publish({
    actor: f.actor,
    candidate,
    dependencies: [],
    operationKey: 'retained-publication'
  });
  const revision = await f.skills.getRevision(f.actor.tenantId, publication.revisionId);
  expect(revision.manifest).toMatchObject({ i18n: saved.i18n });
});
