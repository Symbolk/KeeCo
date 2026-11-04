import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { DeviceAuthorizationPort } from '@keeco/identity';
import {
  assertCompanionGoalDestination,
  companionGoalMigrationSchema,
  companionGoalMigrationDigest,
  CompanionResidencyError,
  CompanionSettingsError,
  type CompanionGoalMigration,
  type CompanionSettingsService,
  type H2hService
} from '@keeco/h2h';
import type { SessionService, SessionGoalContinuation, SessionStore } from '@keeco/session';

export const COMPANION_CLOUD_GOAL_PATHS = ['prepare', 'activate', 'status'].map(
  (action) => `/api/v1/device-resources/companion-goals/${action}`
);

/** Device authentication is not a grant: the cloud account must explicitly permit goal migration. */
export function registerCompanionCloudGoals(
  app: FastifyInstance,
  deps: {
    pool: Pool;
    devices: DeviceAuthorizationPort;
    h2h: H2hService;
    settings: CompanionSettingsService;
    sessions: SessionService;
    goals: SessionGoalContinuation;
    store: SessionStore;
    workspaceId: string;
    workerAuthority: string;
  }
) {
  const assertWorker = async () => {
    if (
      !(
        await deps.pool.query(
          "SELECT 1 FROM companion_worker_presence WHERE authority=$1 AND seen_at>now()-interval '90 seconds'",
          [deps.workerAuthority]
        )
      ).rows.length
    )
      throw new CompanionResidencyError('companion_cloud_worker_offline');
  };
  for (const action of ['prepare', 'activate', 'status'] as const) {
    app.post(`/api/v1/device-resources/companion-goals/${action}`, async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const header = request.headers.authorization;
      const device = header?.startsWith('Bearer ')
        ? await deps.devices.resolveDevicePrincipal({ deviceKey: header.slice(7) })
        : null;
      if (!device?.ownerUserId) return reply.code(401).send();
      const owner = (
        await deps.pool.query(
          "SELECT tenant_id FROM identity_users WHERE id=$1 AND status='active'",
          [device.ownerUserId]
        )
      ).rows[0];
      if (!owner) return reply.code(403).send();
      const actor = { tenantId: String(owner.tenant_id), userId: device.ownerUserId };
      const goalId = z.object({ goalId: z.uuidv7() }).safeParse(request.body);
      if (!goalId.success) return reply.code(400).send();
      const lock = await deps.pool.connect();
      let locked = false;
      try {
        locked = (
          await lock.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked', [
            'companion-migration:' + goalId.data.goalId
          ])
        ).rows[0].locked;
        if (!locked) throw new CompanionResidencyError('companion_goal_migration_busy');
        if (action === 'prepare') {
          const manifest = companionGoalMigrationSchema.parse(request.body);
          await assertWorker();
          const record = (await deps.settings.read(device.accountId)).record;
          assertCompanionGoalDestination(manifest, device.accountId, record.settings);
          const policy = await deps.settings.prepare(device.accountId, record.revision);
          if (!policy) throw new CompanionResidencyError('companion_cloud_not_authorized');
          // Do not discard source-only plugins, files, projects or other resource selections.
          const execution = manifest.execution;
          if (
            execution &&
            Object.entries(execution).some(
              ([key, value]) =>
                key !== 'modelId' && value != null && (!Array.isArray(value) || value.length > 0)
            )
          )
            throw new CompanionResidencyError('companion_goal_dependencies_unavailable');
          const companion = await deps.h2h.sessions.ensure(actor);
          const digest = companionGoalMigrationDigest(manifest);
          // A pre-existing goal outside this migration cannot be overwritten or adopted by its UUID.
          const existing = await deps.pool.query(
            'SELECT id FROM session_goals WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM companion_goal_migrations WHERE goal_id=$1)',
            [manifest.goalId]
          );
          if (existing.rows.length)
            throw new CompanionResidencyError('companion_goal_identity_conflict');
          await deps.pool.query(
            `INSERT INTO companion_goal_migrations
            (goal_id,account_id,device_id,tenant_id,user_id,session_id,digest,manifest,settings_revision,model_id)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(goal_id) DO UPDATE SET digest=excluded.digest,manifest=excluded.manifest,
              settings_revision=excluded.settings_revision,model_id=excluded.model_id,context_token=NULL,prepared_at=now()
            WHERE companion_goal_migrations.account_id=excluded.account_id AND companion_goal_migrations.device_id=excluded.device_id
              AND companion_goal_migrations.state='prepared'
              AND companion_goal_migrations.digest<>excluded.digest
              AND NOT EXISTS(SELECT 1 FROM session_goals WHERE id=excluded.goal_id)`,
            [
              manifest.goalId,
              device.accountId,
              device.deviceId,
              actor.tenantId,
              actor.userId,
              companion.sessionId,
              digest,
              JSON.stringify(manifest),
              record.revision,
              policy.modelId
            ]
          );
          const saved = (
            await deps.pool.query('SELECT * FROM companion_goal_migrations WHERE goal_id=$1', [
              manifest.goalId
            ])
          ).rows[0];
          if (
            saved.account_id !== device.accountId ||
            saved.device_id !== device.deviceId ||
            saved.digest !== digest
          )
            throw new CompanionResidencyError('companion_goal_migration_conflict');
          return {
            goalId: manifest.goalId,
            digest,
            sessionId: saved.session_id,
            state: saved.state,
            modelId: saved.model_id,
            workerAuthority: deps.workerAuthority
          };
        }
        const input = z
          .strictObject({
            goalId: z.uuidv7(),
            digest: z.string().regex(/^[a-f0-9]{64}$/),
            sealedRevision: z.number().int().positive().optional()
          })
          .parse(request.body);
        const row = (
          await deps.pool.query(
            'SELECT * FROM companion_goal_migrations WHERE goal_id=$1 AND account_id=$2 AND device_id=$3',
            [input.goalId, device.accountId, device.deviceId]
          )
        ).rows[0];
        if (
          !row ||
          row.digest !== input.digest ||
          row.user_id !== actor.userId ||
          row.tenant_id !== actor.tenantId
        )
          return reply.code(404).send();
        // A lost acknowledgement after createGoal must reconcile the original receipt.
        if (row.state !== 'active') {
          const existing = (
            await deps.pool.query(
              'SELECT status,revision FROM session_goals WHERE id=$1 AND session_id=$2 AND tenant_id=$3',
              [input.goalId, row.session_id, actor.tenantId]
            )
          ).rows[0];
          if (existing) {
            if (
              companionGoalMigrationSchema.parse(row.manifest).sourceStatus === 'paused' &&
              existing.status === 'active'
            )
              await deps.goals.controlGoal(
                actor,
                { type: 'human', id: actor.userId },
                row.session_id,
                input.goalId,
                { expectedRevision: existing.revision, status: 'paused' }
              );
            await deps.pool.query(
              "UPDATE companion_goal_migrations SET state='active',activated_at=COALESCE(activated_at,now()) WHERE goal_id=$1",
              [input.goalId]
            );
            row.state = 'active';
          }
        }
        if (action === 'activate' && row.state !== 'active') {
          await assertWorker();
          const manifest: CompanionGoalMigration = companionGoalMigrationSchema.parse(row.manifest);
          if (input.sealedRevision !== manifest.sourceRevision + 1)
            throw new CompanionResidencyError('companion_goal_source_not_sealed');
          const record = (await deps.settings.read(device.accountId)).record;
          assertCompanionGoalDestination(manifest, device.accountId, record.settings);
          const currentPolicy = await deps.settings.prepare(device.accountId, record.revision);
          if (!currentPolicy) throw new CompanionResidencyError('companion_cloud_not_authorized');
          // A saved cloud policy may change while a sealed source is retrying. Revalidate
          // the original source ceiling, retain the original deadline, then bind the fresh grant.
          if (record.revision !== row.settings_revision || currentPolicy.modelId !== row.model_id) {
            await deps.pool.query(
              'UPDATE companion_goal_migrations SET settings_revision=$2,model_id=$3 WHERE goal_id=$1',
              [input.goalId, record.revision, currentPolicy.modelId]
            );
            row.settings_revision = record.revision;
            row.model_id = currentPolicy.modelId;
          }
          const scope = { tenantId: actor.tenantId, workspaceId: deps.workspaceId };
          const human = { type: 'human' as const, id: actor.userId };
          if (manifest.history) {
            const status = row.context_token
              ? await deps.sessions.submissionStatus(
                  actor.tenantId,
                  actor.userId,
                  row.context_token
                )
              : null;
            if (!row.context_token || status?.status === 'not_found') {
              const draft = await deps.sessions.createDraft(actor.tenantId, human);
              await deps.pool.query(
                'UPDATE companion_goal_migrations SET context_token=$2 WHERE goal_id=$1',
                [input.goalId, draft.submissionToken]
              );
              row.context_token = draft.submissionToken;
            }
            const imported = await deps.sessions.submit(scope, human, {
              sessionId: row.session_id,
              submissionToken: row.context_token,
              kind: 'context',
              content: { text: manifest.history }
            });
            if (!imported.ok) throw new CompanionResidencyError('companion_context_import_refused');
          }
          const session = await deps.store.getSession(scope, row.session_id);
          if (!session) throw new CompanionResidencyError('companion_cloud_unavailable');
          const prepared = new Date(row.prepared_at);
          const goal = await deps.goals.createGoal(scope, row.session_id, {
            actor: human,
            expectedCompanionPolicy: {
              accountId: device.accountId,
              revision: record.executionRevision ?? record.revision
            },
            goalId: manifest.goalId,
            objective: manifest.objective,
            stopEpoch: session.stopEpoch,
            now: prepared,
            nextWake:
              manifest.sourceStatus === 'paused'
                ? null
                : manifest.nextWake
                  ? new Date(manifest.nextWake)
                  : null,
            quota: {
              maxWakes: manifest.remainingWakes,
              ...(manifest.remainingTokens === null ? {} : { maxTokens: manifest.remainingTokens }),
              ...(manifest.deadline === null
                ? {}
                : { maxElapsedMs: Date.parse(manifest.deadline) - prepared.getTime() })
            },
            ...(manifest.intervalMs === null
              ? {}
              : {
                  continuationPolicy: {
                    intervalMs: manifest.intervalMs,
                    maxWakes: manifest.remainingWakes
                  }
                }),
            execution: {
              modelId: row.model_id,
              plugins: [],
              connectors: [],
              attachmentVersionIds: []
            }
          });
          if (manifest.sourceStatus === 'paused' && goal.status === 'active')
            await deps.goals.controlGoal(scope, human, row.session_id, goal.id, {
              expectedRevision: goal.revision,
              status: 'paused'
            });
          await deps.pool.query(
            "UPDATE companion_goal_migrations SET state='active',activated_at=COALESCE(activated_at,now()) WHERE goal_id=$1",
            [manifest.goalId]
          );
          row.state = 'active';
        }
        return {
          goalId: input.goalId,
          digest: row.digest,
          sessionId: row.session_id,
          state: row.state,
          workerAuthority: deps.workerAuthority
        };
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply.code(400).send({ error: { code: 'companion_migration_invalid' } });
        if (error instanceof CompanionSettingsError)
          return reply.code(error.status).send({ error: { code: error.code } });
        if (error instanceof CompanionResidencyError)
          return reply.code(409).send({ error: { code: error.code } });
        throw error;
      } finally {
        try {
          if (locked)
            await lock.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [
              'companion-migration:' + goalId.data.goalId
            ]);
        } finally {
          lock.release();
        }
      }
    });
  }
}
