import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import {
  AgentAuthoringService,
  SqliteAgentPlatformStore,
  WorkflowAuthoringService,
  WorkflowLifecycleService
} from '@keeco/agent-platform';
import { registerLocalWorkflowRoutes } from '../apps/api/src/local-workflows.js';

// Real storage and authoring metadata. No execution, model substitute or ASR.
it('local workflow HTTP: persistence, CAS, publication and owner boundaries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-workflow-authoring-'));
  const path = join(root, 'authoring.sqlite');
  let db = await SqliteDatabase.open(path);
  let app = Fastify();
  let actor = await ensureTestLocalOwner(db);
  let authenticated = true;
  const register = async () => {
    const store = await SqliteAgentPlatformStore.open(db);
    const service = new WorkflowAuthoringService(store);
    const lifecycle = new WorkflowLifecycleService(store);
    registerLocalWorkflowRoutes(app, {
      db,
      store,
      service,
      lifecycle,
      resolveActor: async () => {
        if (!authenticated)
          throw Object.assign(new Error('authentication_required'), { statusCode: 401 });
        return actor;
      },
      currentActor: async () => (authenticated ? actor : null)
    });
    return { store, service, lifecycle };
  };
  const request = async (url: string, payload?: Record<string, unknown>, status = 200) => {
    const response = await app.inject({
      url,
      method: payload ? 'POST' : 'GET',
      ...(payload ? { payload } : {})
    });
    expect(response.statusCode, response.body).toBe(status);
    return response.json();
  };
  const spec = {
    apiVersion: 'workflow.tlaic.io/v1alpha1',
    kind: 'Workflow',
    metadata: { key: 'authoring-check', name: 'Authoring check' },
    graph: { nodes: [{ id: 'extract', kind: 'tool', name: 'Extract' }], controlEdges: [] },
    triggerContract: { triggers: [{ id: 'manual', kind: 'manual' }] }
  };
  try {
    const { store, service } = await register();
    const directory = await request('/api/v1/workflows/approvers');
    expect(directory.members.map((member: { id: string }) => member.id)).toEqual([actor.userId]);
    expect((await db.query('SELECT id FROM identity_accounts')).rows).toEqual([]);
    const created = await request(
      '/api/v1/workflows',
      { name: 'Authoring check', spec, idempotencyKey: 'owner-create' },
      201
    );
    const workflowId = created.id as string;
    const target = '?workflowId=' + workflowId;
    expect(
      (
        await request('/api/v1/workflows', {
          name: 'Authoring check',
          spec,
          idempotencyKey: 'owner-create'
        })
      ).id
    ).toBe(workflowId);
    const foreignActor = newEntityId();
    const { workflow: foreign } = await service.createWorkflow({
      tenantId: actor.tenantId,
      actor: foreignActor,
      name: 'Foreign',
      spec,
      idempotencyKey: 'foreign-create'
    });
    await request(
      '/api/v1/workflows',
      { name: 'Foreign', spec, idempotencyKey: 'foreign-create' },
      409
    );
    const foreignRevision = await service.pinRevision({
      tenantId: actor.tenantId,
      workflowId: foreign.id,
      actor: foreignActor
    });
    expect((await request('/api/v1/workflows')).map((row: { id: string }) => row.id)).toEqual([
      workflowId
    ]);
    for (const route of [
      'detail',
      'draft',
      'editor-document',
      'revisions',
      'releases',
      'draft/validation'
    ])
      await request('/api/v1/workflows/' + route + '?workflowId=' + foreign.id, undefined, 404);
    await request(
      '/api/v1/workflows/revisions/detail?revisionId=' +
        foreignRevision.id +
        target.replace('?', '&'),
      undefined,
      404
    );
    await request(
      '/api/v1/workflows/rename?workflowId=' + foreign.id,
      { expectedVersion: 1, name: 'Forbidden' },
      404
    );
    await request('/api/v1/workflows/detail?workflowId=a&workflowId=b', undefined, 400);
    const ownedAgent = await new AgentAuthoringService(store).createAgent({
      tenantId: actor.tenantId,
      actor: actor.userId,
      name: 'Owned'
    });
    const otherAgent = await new AgentAuthoringService(store).createAgent({
      tenantId: actor.tenantId,
      actor: foreignActor,
      name: 'Other'
    });
    await request(
      '/api/v1/agents/bound-workflow/upsert?agentId=' + ownedAgent.agent.id,
      { workflowId: foreign.id },
      404
    );
    await request(
      '/api/v1/agents/bound-workflow/upsert?agentId=' + otherAgent.agent.id,
      { workflowId },
      404
    );
    await request('/api/v1/agents/bound-workflow/delete?agentId=' + otherAgent.agent.id, {}, 404);
    await request('/api/v1/agents/bound-workflow/upsert?agentId=' + ownedAgent.agent.id, {
      workflowId
    });
    await request('/api/v1/agents/bound-workflow/delete?agentId=' + ownedAgent.agent.id, {});

    const renamed = await request('/api/v1/workflows/rename' + target, {
      expectedVersion: 1,
      name: 'Saved workflow'
    });
    expect(renamed.version).toBe(2);
    await request(
      '/api/v1/workflows/rename' + target,
      { expectedVersion: 1, name: 'Stale overwrite' },
      409
    );
    const draft = await request('/api/v1/workflows/draft' + target);
    draft.spec.metadata.description = 'Saved description';
    const saved = await request('/api/v1/workflows/draft/save' + target, {
      expectedVersion: draft.version,
      spec: draft.spec
    });
    expect(saved.version).toBe(draft.version + 1);
    await request(
      '/api/v1/workflows/draft/save' + target,
      { expectedVersion: draft.version, spec: draft.spec },
      409
    );
    const editor = await request('/api/v1/workflows/editor-document' + target);
    await request('/api/v1/workflows/editor-document/save' + target, {
      expectedVersion: editor.viewVersion,
      document: editor.document
    });
    await request(
      '/api/v1/workflows/editor-document/save' + target,
      { expectedVersion: editor.viewVersion, document: editor.document },
      409
    );
    const { candidate } = await request('/api/v1/workflows/candidates' + target, {}, 201);
    await request(
      '/api/v1/workflows/candidates/validations' + target + '&candidateId=' + candidate.id,
      {}
    );
    const { revision } = await request(
      '/api/v1/workflows/candidates/admission-decisions' + target + '&candidateId=' + candidate.id,
      {},
      201
    );
    const publication = await request(
      '/api/v1/workflows/releases' + target,
      { revisionId: revision.id, channel: 'stable', environmentId: newEntityId() },
      201
    );
    expect(
      (
        await request(
          '/api/v1/workflows/runtime-revisions/detail?workflowRuntimeRevisionId=' +
            publication.runtimeRevision.id
        )
      ).workflowId
    ).toBe(workflowId);
    const snapshot = await request('/api/v1/workflows/debug-snapshots' + target, {}, 201);
    const debug = await request(
      '/api/v1/workflows/debug-snapshots/runtime-revisions' +
        target +
        '&workflowAuthoringSnapshotId=' +
        snapshot.id,
      {},
      201
    );
    const unavailable = await request(
      '/api/v1/workflows/debug-runtime-revisions/executions' +
        target +
        '&workflowDebugRuntimeRevisionId=' +
        debug.id,
      { payload: {} },
      501
    );
    expect(unavailable.error.code).toBe('host_capability_unavailable');
    expect(unavailable.executionId).toBeUndefined();
    expect(await request('/api/v1/workflows/authorization-mode')).toEqual({
      mode: 'enforce',
      scope: 'platform_runtime',
      persistent: false
    });
    await request('/api/v1/workflows/authorization-mode', { mode: 'observe' }, 403);
    authenticated = false;
    await request('/api/v1/workflows', undefined, 401);
    authenticated = true;

    await app.close();
    await db.close();
    db = await SqliteDatabase.open(path);
    app = Fastify();
    await register();
    expect((await request('/api/v1/workflows/detail' + target)).name).toBe('Saved workflow');
    expect((await request('/api/v1/workflows/draft' + target)).digest).toBe(saved.digest);
    expect((await request('/api/v1/workflows/editor-document' + target)).viewVersion).toBe(
      editor.viewVersion + 1
    );
    expect((await request('/api/v1/workflows/releases' + target))[0].id).toBe(
      publication.release.id
    );
    await request(
      '/api/v1/workflows/releases/revocations' + target + '&releaseId=' + publication.release.id,
      { reasonCode: 'withdrawn' }
    );
    // Independent runtime revision lookup must resolve the workflow's owner, even with a decoy workflowId.
    actor = { ...actor, userId: foreignActor };
    await request(
      '/api/v1/workflows/runtime-revisions/detail?workflowRuntimeRevisionId=' +
        publication.runtimeRevision.id +
        '&workflowId=' +
        foreign.id,
      undefined,
      404
    );
  } finally {
    await app.close();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
