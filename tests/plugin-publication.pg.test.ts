import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { Context } from 'cordis';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { ArtifactService, InMemoryBlobStore, PgArtifactMetaStore } from '@keeco/artifacts';
import { AgentRunService, PgRunStore, RunCompositionAdmissionError } from '@keeco/agent-runtime';
import {
  assertUnpublishedComposition,
  compositionArtifactVerifier,
  cordisHost,
  executionCompositionScope,
  lockProfile,
  PgCompositionPublicationStore,
  preparePublishedComposition,
  resolveProfile
} from '@keeco/plugins';

const configPath = resolve('.local/test-database.yaml');
let pool: Pool | null = null;
afterAll(async () => {
  await pool?.end();
});

it.skipIf(!existsSync(configPath))(
  'publishes exact-code revisions with cross-process CAS and retains rollback targets',
  async () => {
    const config = await loadConfig(configPath);
    if (!config.database) throw new Error('Test database is not configured');
    const schema = `plugin_pub_${randomUUID().replaceAll('-', '')}`;
    pool = createPool({ ...config.database, schema }, () => {});
    await migrate(pool, resolve('migrations'), schema);
    const scope = executionCompositionScope(`test-${randomUUID()}`, 'workspace');
    const artifacts = new ArtifactService(new PgArtifactMetaStore(pool), new InMemoryBlobStore());
    const stage = async (content: string) => {
      const digest = `sha256:${createHash('sha256').update(content).digest('hex')}`;
      const { record } = await artifacts.put({
        tenantId: scope,
        name: 'plugin-package',
        mediaType: 'application/octet-stream',
        content: (async function* () {
          yield Buffer.from(content);
        })(),
        createdBy: 'test',
        expectedDigest: digest
      });
      return { artifactId: record.id, digest };
    };
    const artifact1 = await stage('version-one');
    const artifact2 = await stage('version-two');
    const profile = resolveProfile(
      [
        {
          id: scope,
          version: '1.0.0',
          peers: cordisHost,
          entries: [{ id: 'test-plugin', name: '@test/plugin' }]
        }
      ],
      cordisHost
    );
    const revision1 = lockProfile(profile, [
      {
        name: '@test/plugin',
        version: '1.0.0',
        tenantId: scope,
        ...artifact1
      }
    ]);
    const revision2 = lockProfile(profile, [
      {
        name: '@test/plugin',
        version: '1.0.1',
        tenantId: scope,
        ...artifact2
      }
    ]);
    const firstProcess = new PgCompositionPublicationStore(pool);
    const secondProcess = new PgCompositionPublicationStore(pool);
    const verifyArtifact = compositionArtifactVerifier(artifacts);
    const root = new Context();
    let activeFibers = 0;
    let oldCandidate: Awaited<ReturnType<typeof preparePublishedComposition>> | null = null;
    let newCandidate: Awaited<ReturnType<typeof preparePublishedComposition>> | null = null;
    const localModule = (version: string, digest: string, content: string) => ({
      name: '@test/plugin',
      version,
      digest,
      plugin: {
        apply(ctx: Context) {
          ctx.effect(() => {
            activeFibers += 1;
            return () => {
              activeFibers -= 1;
            };
          });
        }
      },
      openCode: async function* () {
        yield Buffer.from(content);
      }
    });
    const staticRuns = new PgRunStore(pool, { scope, localPublicationId: null });
    const submit = (store: PgRunStore, idempotencyKey: string) =>
      store.submitRun({
        runId: randomUUID(),
        taskId: randomUUID(),
        tenantId: scope,
        workspaceId: 'run-workspace',
        authority: 'test',
        idempotencyKey,
        idempotencyDigest: `digest-${idempotencyKey}`,
        prompt: 'composition admission',
        tools: [],
        budget: { maxCalls: 1, maxAttemptsPerCall: 1, runDeadlineMs: 60_000 },
        binding: null,
        principal: null,
        history: null,
        now: new Date()
      });
    const queueCall = async (store: PgRunStore, runId: string, callId: string) => {
      const run = await store.getRun(runId);
      if (!run) throw new Error('Run is missing');
      const decision = await store.commitDriver({
        runId,
        expectedVersion: run.driverVersion,
        expectedGeneration: run.leaseGeneration,
        now: new Date(),
        patch: { status: 'running', driverState: { queued: callId } },
        calls: [
          {
            callId,
            kind: 'tool',
            capabilityId: 'test.echo',
            capabilityVersion: '1.0.0',
            input: {},
            idempotencyKey: callId,
            sideEffect: 'none',
            deadlineAt: null
          }
        ]
      });
      expect(decision.outcome).toBe('committed');
    };
    try {
      await expect(assertUnpublishedComposition(secondProcess, scope)).resolves.toBeUndefined();
      expect((await submit(staticRuns, 'before-publish')).run.composition).toEqual({
        publicationId: null,
        generation: 0
      });
      await firstProcess.save(revision1);
      await firstProcess.save(revision2);
      const storedFirst = await firstProcess.get(revision1.publicationId);
      if (!storedFirst) throw new Error('First publication was not retained');
      oldCandidate = await preparePublishedComposition(
        root,
        storedFirst,
        [localModule('1.0.0', artifact1.digest, 'version-one')],
        verifyArtifact
      );
      expect(activeFibers).toBe(1);
      await expect(artifacts.remove(scope, artifact1.artifactId)).rejects.toThrow(
        'published plugin artifact'
      );
      await expect(
        firstProcess.publish(scope, 0, revision1.publicationId, async () => {
          throw new Error('Executable artifact bytes are unavailable');
        })
      ).rejects.toThrow('unavailable');
      expect((await firstProcess.head(scope)).generation).toBe(0);
      expect(
        (await firstProcess.publish(scope, 0, revision1.publicationId, verifyArtifact))?.generation
      ).toBe(1);
      expect((await secondProcess.head(scope)).publicationId).toBe(revision1.publicationId);
      await expect(submit(staticRuns, 'static-after-publish')).rejects.toBeInstanceOf(
        RunCompositionAdmissionError
      );
      const submission = new AgentRunService({
        store: staticRuns,
        scope: { tenantId: scope, workspaceId: 'run-workspace' },
        authority: 'test',
        targets: []
      });
      await expect(
        submission.submit({ idempotencyKey: 'service-after-publish', prompt: 'hello' })
      ).resolves.toMatchObject({ outcome: 'refused', reason: 'missing_service' });
      expect(
        await staticRuns.getRunByIdempotency(
          { tenantId: scope, workspaceId: 'run-workspace' },
          'service-after-publish'
        )
      ).toBeNull();
      const firstRuns = new PgRunStore(pool, {
        scope,
        localPublicationId: revision1.publicationId
      });
      const firstRun = await submit(firstRuns, 'revision-one');
      expect(firstRun.run.composition).toEqual({
        publicationId: revision1.publicationId,
        generation: 1
      });
      await queueCall(firstRuns, firstRun.run.id, 'old-call');
      await expect(assertUnpublishedComposition(secondProcess, scope)).rejects.toThrow(
        'not prepared on this execution node'
      );
      const storedSecond = await secondProcess.get(revision2.publicationId);
      if (!storedSecond) throw new Error('Second publication was not retained');
      newCandidate = await preparePublishedComposition(
        root,
        storedSecond,
        [localModule('1.0.1', artifact2.digest, 'version-two')],
        verifyArtifact
      );
      expect(activeFibers).toBe(2);
      expect(
        await secondProcess.publish(scope, 0, revision2.publicationId, verifyArtifact)
      ).toBeNull();
      expect(
        (await secondProcess.publish(scope, 1, revision2.publicationId, verifyArtifact))?.generation
      ).toBe(2);
      await expect(submit(firstRuns, 'old-node-after-switch')).rejects.toBeInstanceOf(
        RunCompositionAdmissionError
      );
      const secondRuns = new PgRunStore(pool, {
        scope,
        localPublicationId: revision2.publicationId
      });
      const secondRun = await submit(secondRuns, 'revision-two');
      expect(secondRun.run.composition).toEqual({
        publicationId: revision2.publicationId,
        generation: 2
      });
      await queueCall(secondRuns, secondRun.run.id, 'new-call');
      expect(await firstRuns.listActiveRunIds(10)).toContain(firstRun.run.id);
      expect(await firstRuns.listActiveRunIds(10)).not.toContain(secondRun.run.id);
      expect(await secondRuns.listActiveRunIds(10)).toContain(secondRun.run.id);
      expect(
        (
          await secondRuns.claimDispatch({
            workerId: 'new-worker',
            leaseTtlMs: 1000,
            now: new Date()
          })
        )?.call.id
      ).toBe('new-call');
      expect(
        (
          await firstRuns.claimDispatch({
            workerId: 'old-worker',
            leaseTtlMs: 1000,
            now: new Date()
          })
        )?.call.id
      ).toBe('old-call');
      expect((await firstRuns.getRun(firstRun.run.id))?.composition).toEqual({
        publicationId: revision1.publicationId,
        generation: 1
      });
      expect((await firstProcess.get(revision1.publicationId))?.artifacts).toEqual(
        revision1.artifacts
      );
      expect(
        (await firstProcess.publish(scope, 2, revision1.publicationId, verifyArtifact))?.generation
      ).toBe(3);
      expect((await secondProcess.head(scope)).publicationId).toBe(revision1.publicationId);
      expect((await submit(firstRuns, 'revision-one-rollback')).run.composition).toEqual({
        publicationId: revision1.publicationId,
        generation: 3
      });
      expect(activeFibers).toBe(2);
    } finally {
      await newCandidate?.composition.dispose();
      await oldCandidate?.composition.dispose();
      expect(activeFibers).toBe(0);
      await pool.query(
        "DELETE FROM agent_attempts WHERE run_id IN (SELECT id FROM agent_runs WHERE tenant_id=$1 AND workspace_id='run-workspace')",
        [scope]
      );
      await pool.query(
        "DELETE FROM agent_outbox WHERE run_id IN (SELECT id FROM agent_runs WHERE tenant_id=$1 AND workspace_id='run-workspace')",
        [scope]
      );
      await pool.query(
        "DELETE FROM agent_calls WHERE run_id IN (SELECT id FROM agent_runs WHERE tenant_id=$1 AND workspace_id='run-workspace')",
        [scope]
      );
      await pool.query(
        "DELETE FROM agent_run_events WHERE run_id IN (SELECT id FROM agent_runs WHERE tenant_id=$1 AND workspace_id='run-workspace')",
        [scope]
      );
      await pool.query(
        "DELETE FROM agent_tasks WHERE run_id IN (SELECT id FROM agent_runs WHERE tenant_id=$1 AND workspace_id='run-workspace')",
        [scope]
      );
      await pool.query(
        "DELETE FROM agent_runs WHERE tenant_id=$1 AND workspace_id='run-workspace'",
        [scope]
      );
      await pool.query('DELETE FROM plugin_composition_heads WHERE scope = $1', [scope]);
      await pool.query(
        'DELETE FROM plugin_composition_artifact_pins WHERE publication_id IN ($1, $2)',
        [revision1.publicationId, revision2.publicationId]
      );
      await pool.query(
        'DELETE FROM plugin_composition_publications WHERE publication_id IN ($1, $2)',
        [revision1.publicationId, revision2.publicationId]
      );
      await artifacts.remove(scope, artifact1.artifactId);
      await artifacts.remove(scope, artifact2.artifactId);
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    }
  }
);
