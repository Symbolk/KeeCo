import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P12c batch 4 wiring: the workflow production chain over HTTP — legacy paths
 * (candidates / validations / admission-decisions / revocations / releases /
 * runtime-revisions), evidence-computed admission, idempotent publish/revoke
 * and the minted deployment/runtime/composition pins. Domain semantics live
 * in tests/agent-platform-workflow-lifecycle.test.ts; this file proves wiring.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const SPEC = {
  apiVersion: 'workflow.tlaic.io/v1alpha1',
  kind: 'Workflow',
  metadata: { key: 'etl-daily', name: 'ETL Daily' },
  graph: { nodes: [{ id: 'n1', kind: 'tool', name: 'Extract' }], controlEdges: [] },
  triggerContract: {
    triggers: [
      { id: 't1', kind: 'schedule', schedule: { cron: '17 9 * * *', timezone: 'Asia/Shanghai' } }
    ]
  }
};

describe('workflow production wiring without a database', () => {
  it('leaves routes unregistered', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect(
      (await built.app.inject({ method: 'POST', url: '/api/v1/workflows/candidates?workflowId=x' }))
        .statusCode
    ).toBe(404);
    expect(
      (await built.app.inject({ url: '/api/v1/workflows/releases?workflowId=x' })).statusCode
    ).toBe(404);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('workflow production wiring (PostgreSQL)', () => {
  async function appWithWorkflows(): Promise<{
    server: FastifyInstance;
    cookie: () => Promise<string>;
  }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      await setup.query(
        `TRUNCATE workflow_plugin_resolutions, agent_installation_configurations, agent_evidence, agent_candidate_configuration_resolutions, plugin_resolutions, plugin_provider_revisions, plugin_definitions,
       agent_candidate_artifacts, agent_construction_artifacts,
       agent_artifact_revisions, agent_candidate_sources,
       agent_construction_step_evidence, agent_construction_resolution_items,
       agent_construction_outputs, agent_construction_inputs,
       agent_construction_runs, agent_source_snapshots, workflow_debug_runtime_revisions, workflow_runtime_revisions, workflow_release_revocations,
         workflow_production_releases, workflow_admission_decisions,
         workflow_validation_evidence, workflow_candidates, workflow_authoring_snapshots,
         workflow_revisions, workflow_editor_documents, workflow_drafts, workflows,
         agent_installations, agent_release_revocations, agent_releases,
         agent_admission_decisions, agent_candidates, agent_revisions,
         agent_editor_documents, agent_drafts, agent_runtime_package_drafts, agents`
      );
    } finally {
      await setup.end();
    }
    const identityStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: identityStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'producer@example.com',
      displayName: 'Producer',
      password: 'producer-password-1'
    });
    // Round 23: mirror the injected subject into the PG directory the
    // authorization plane inside buildApp reads.
    await mirrorDirectorySubjects(fileConfig.database, identityStore, 'local');
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    const cookie = async (): Promise<string> => {
      const login = await identity.login({
        email: 'producer@example.com',
        password: 'producer-password-1',
        ip: null,
        userAgent: null
      });
      if (!login.ok) throw new Error('test login failed');
      return `${config.identity.cookieName}=${login.sessionToken}`;
    };
    return { server: built.app, cookie };
  }

  async function admittedRevision(server: FastifyInstance, session: string) {
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/workflows',
      headers: { cookie: session },
      payload: { name: 'ETL Daily', spec: SPEC }
    });
    const workflowId = (created.json() as { id: string }).id;
    const candidate = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/candidates?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    expect(candidate.statusCode).toBe(201);
    const candidateBody = candidate.json() as {
      candidate: { id: string };
      snapshot: { purpose: string };
      created: boolean;
    };
    expect(candidateBody.created).toBe(true);
    expect(candidateBody.snapshot.purpose).toBe('admission');
    const candidateId = candidateBody.candidate.id;

    const validations = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/candidates/validations?workflowId=${workflowId}&candidateId=${candidateId}`,
      headers: { cookie: session }
    });
    expect(validations.statusCode).toBe(200);
    const rows = validations.json() as { suite: string; result: string }[];
    expect(rows[0]?.suite).toBe('spec-canonical');
    expect(rows[0]?.result).toBe('passed');

    const admission = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/candidates/admission-decisions?workflowId=${workflowId}&candidateId=${candidateId}`,
      headers: { cookie: session }
    });
    expect(admission.statusCode).toBe(201);
    const admissionBody = admission.json() as {
      decision: { id: string; outcome: string };
      revision?: { id: string };
    };
    expect(admissionBody.decision.outcome).toBe('approved');
    if (!admissionBody.revision) throw new Error('approval must mint a revision');
    return {
      workflowId,
      candidateId,
      decisionId: admissionBody.decision.id,
      revisionId: admissionBody.revision.id
    };
  }

  it('runs the full production chain over HTTP', async () => {
    const { server, cookie } = await appWithWorkflows();
    const session = await cookie();
    const { workflowId, candidateId, revisionId } = await admittedRevision(server, session);

    // Candidate replay returns 200 with the same id.
    const replay = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/candidates?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { candidate: { id: string } }).candidate.id).toBe(candidateId);

    // Publish: 201 with deployment/runtime/composition pins; replay 200.
    const published = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/releases?workflowId=${workflowId}`,
      headers: { cookie: session },
      payload: {
        revisionId,
        channel: 'stable',
        releaseNotes: 'first',
        rolloutConstraints: [],
        environmentId: 'env-local'
      }
    });
    expect(published.statusCode).toBe(201);
    const publication = published.json() as {
      release: { id: string; revoked: boolean };
      deploymentRevision: { id: string; revisionDigest: string };
      runtimeRevision: { id: string; revisionDigest: string };
      runtimeCompositionRevisionId: string;
      runtimeCompositionRevisionDigest: string;
    };
    expect(publication.release.revoked).toBe(false);
    expect(publication.deploymentRevision.revisionDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(publication.runtimeRevision.revisionDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(publication.runtimeCompositionRevisionDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

    const runnableReleases = await server.inject({
      url: `/api/v1/workflows/releases?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    expect(runnableReleases.statusCode).toBe(200);
    expect(
      (runnableReleases.json() as { id: string; runtimeRevisionId: string }[]).find(
        (entry) => entry.id === publication.release.id
      )?.runtimeRevisionId
    ).toBe(publication.runtimeRevision.id);

    const immutableRevision = await server.inject({
      url: `/api/v1/workflows/revisions/detail?workflowId=${workflowId}&revisionId=${revisionId}`,
      headers: { cookie: session }
    });
    expect(immutableRevision.statusCode).toBe(200);
    expect(immutableRevision.json()).toMatchObject({
      id: revisionId,
      workflowId,
      canonicalSpec: SPEC
    });

    const republish = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/releases?workflowId=${workflowId}`,
      headers: { cookie: session },
      payload: { revisionId, channel: 'stable', environmentId: 'env-local' }
    });
    expect(republish.statusCode).toBe(200);
    expect((republish.json() as { release: { id: string } }).release.id).toBe(
      publication.release.id
    );

    // Runtime revision detail follows the legacy query shape.
    const runtime = await server.inject({
      url: `/api/v1/workflows/runtime-revisions/detail?workflowId=${workflowId}&workflowRuntimeRevisionId=${publication.runtimeRevision.id}`,
      headers: { cookie: session }
    });
    expect(runtime.statusCode).toBe(200);
    expect((runtime.json() as { workflowReleaseId: string }).workflowReleaseId).toBe(
      publication.release.id
    );

    // Revocation tombstone shows up in the release list.
    const revoked = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/releases/revocations?workflowId=${workflowId}&releaseId=${publication.release.id}`,
      headers: { cookie: session },
      payload: { reasonCode: 'rollback' }
    });
    expect(revoked.statusCode).toBe(200);
    const releases = await server.inject({
      url: `/api/v1/workflows/releases?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    const row = (
      releases.json() as { id: string; revoked: boolean; revocationReasonCode?: string }[]
    ).find((r) => r.id === publication.release.id);
    expect(row?.revoked).toBe(true);
    expect(row?.revocationReasonCode).toBe('rollback');
  });

  it('maps production-chain errors to HTTP statuses', async () => {
    const { server, cookie } = await appWithWorkflows();
    const session = await cookie();

    const anonymous = await server.inject({
      method: 'POST',
      url: '/api/v1/workflows/candidates?workflowId=wf_x'
    });
    expect(anonymous.statusCode).toBe(401);

    const missingCandidate = await server.inject({
      method: 'POST',
      url: '/api/v1/workflows/candidates/admission-decisions?workflowId=wf_x&candidateId=wcnd_x',
      headers: { cookie: session }
    });
    expect(missingCandidate.statusCode).toBe(404);
    expect((missingCandidate.json() as { error: { code: string } }).error.code).toBe(
      'workflow_candidate_not_found'
    );

    // Denied admission (missing evidence) yields no revision; an author-pinned
    // revision cannot be published (no admission provenance).
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/workflows',
      headers: { cookie: session },
      payload: {
        name: 'ETL Daily',
        spec: { ...SPEC, evaluationPolicy: { requiredSuites: ['suite-e2e'] } }
      }
    });
    const workflowId = (created.json() as { id: string }).id;
    const candidate = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/candidates?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    const candidateId = (candidate.json() as { candidate: { id: string } }).candidate.id;
    const denied = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/candidates/admission-decisions?workflowId=${workflowId}&candidateId=${candidateId}`,
      headers: { cookie: session }
    });
    const deniedBody = denied.json() as {
      decision: { outcome: string; reasonCodes: string[] };
      revision?: unknown;
    };
    expect(deniedBody.decision.outcome).toBe('denied');
    expect(deniedBody.decision.reasonCodes).toEqual(['evidence_missing.suite-e2e']);
    expect(deniedBody.revision).toBeUndefined();

    const pinned = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/revisions/pin?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    expect(pinned.statusCode).toBe(201);
    const pinnedId = (pinned.json() as { id: string }).id;
    const publishPinned = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/releases?workflowId=${workflowId}`,
      headers: { cookie: session },
      payload: { revisionId: pinnedId, channel: 'stable', environmentId: 'env-local' }
    });
    expect(publishPinned.statusCode).toBe(422);
    expect((publishPinned.json() as { error: { code: string } }).error.code).toBe(
      'agent_approval_required'
    );
  });

  it('admission revocation over HTTP closes publishing', async () => {
    const { server, cookie } = await appWithWorkflows();
    const session = await cookie();
    const { workflowId, candidateId, decisionId, revisionId } = await admittedRevision(
      server,
      session
    );

    const revoked = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/candidates/admission-decisions/revocations?workflowId=${workflowId}&candidateId=${candidateId}&decisionId=${decisionId}`,
      headers: { cookie: session },
      payload: { reasonCodes: ['policy_change'] }
    });
    expect(revoked.statusCode).toBe(200);
    expect((revoked.json() as { outcome: string }).outcome).toBe('revoked');

    const publish = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/releases?workflowId=${workflowId}`,
      headers: { cookie: session },
      payload: { revisionId, channel: 'stable', environmentId: 'env-local' }
    });
    expect(publish.statusCode).toBe(422);
    expect((publish.json() as { error: { code: string } }).error.code).toBe(
      'agent_approval_revoked'
    );
  });

  it('runs the debug snapshot → compile chain over HTTP', async () => {
    const { server, cookie } = await appWithWorkflows();
    const session = await cookie();
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/workflows',
      headers: { cookie: session },
      payload: { name: 'ETL Daily', spec: SPEC }
    });
    const workflowId = (created.json() as { id: string }).id;

    const snapshot = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/debug-snapshots?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    expect(snapshot.statusCode).toBe(201);
    const snapshotBody = snapshot.json() as { id: string; purpose: string };
    expect(snapshotBody.purpose).toBe('debug');
    const snapshotReplay = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/debug-snapshots?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    expect(snapshotReplay.statusCode).toBe(200);
    expect((snapshotReplay.json() as { id: string }).id).toBe(snapshotBody.id);

    const compiled = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/debug-snapshots/runtime-revisions?workflowId=${workflowId}&workflowAuthoringSnapshotId=${snapshotBody.id}`,
      headers: { cookie: session },
      payload: {}
    });
    expect(compiled.statusCode).toBe(201);
    const revision = compiled.json() as {
      id: string;
      workflowAuthoringSnapshotId: string;
      revisionDigest: string;
      triggers: { triggerId: string; kind: string }[];
      expiresAt: string;
    };
    expect(revision.workflowAuthoringSnapshotId).toBe(snapshotBody.id);
    expect(revision.revisionDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(revision.triggers).toEqual([{ triggerId: 'workflow-debug-manual', kind: 'manual' }]);
    expect(Date.parse(revision.expiresAt)).toBeGreaterThan(Date.now());

    const compileReplay = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/debug-snapshots/runtime-revisions?workflowId=${workflowId}&workflowAuthoringSnapshotId=${snapshotBody.id}`,
      headers: { cookie: session },
      payload: {}
    });
    expect(compileReplay.statusCode).toBe(200);
    expect((compileReplay.json() as { id: string }).id).toBe(revision.id);
  });

  it('maps debug-surface errors to HTTP statuses', async () => {
    const { server, cookie } = await appWithWorkflows();
    const session = await cookie();

    const anonymous = await server.inject({
      method: 'POST',
      url: '/api/v1/workflows/debug-snapshots?workflowId=wf_x'
    });
    expect(anonymous.statusCode).toBe(401);

    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/workflows',
      headers: { cookie: session },
      payload: { name: 'ETL Daily', spec: SPEC }
    });
    const workflowId = (created.json() as { id: string }).id;

    const unknownSnapshot = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/debug-snapshots/runtime-revisions?workflowId=${workflowId}&workflowAuthoringSnapshotId=wsh_x`,
      headers: { cookie: session },
      payload: {}
    });
    expect(unknownSnapshot.statusCode).toBe(404);
    expect((unknownSnapshot.json() as { error: { code: string } }).error.code).toBe(
      'workflow_snapshot_not_found'
    );

    // A semantically invalid draft snapshots into a 422.
    const draft = await server.inject({
      url: `/api/v1/workflows/draft?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    const draftVersion = (draft.json() as { version: number }).version;
    await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/draft/save?workflowId=${workflowId}`,
      headers: { cookie: session },
      payload: {
        expectedVersion: draftVersion,
        spec: { ...SPEC, metadata: { key: '', name: 'ETL Daily' } }
      }
    });
    const snapshot = await server.inject({
      method: 'POST',
      url: `/api/v1/workflows/debug-snapshots?workflowId=${workflowId}`,
      headers: { cookie: session }
    });
    expect(snapshot.statusCode).toBe(422);
    expect((snapshot.json() as { error: { code: string } }).error.code).toBe(
      'agent_spec_not_valid'
    );
  });
});
