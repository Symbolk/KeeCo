import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { activateCompanionDestination, companionDestination } from './companion-execution.js';
import { z } from 'zod';
import type { DeviceAuthorizationPort } from '@keeco/identity';
import {
  assertCompanionGoalDestination,
  COMPANION_GOAL_PREPARE_MAX_BYTES,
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
    workerSessions: SessionService;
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
    const path = `/api/v1/device-resources/companion-goals/${action}`;
    const options = action === 'prepare' ? { bodyLimit: COMPANION_GOAL_PREPARE_MAX_BYTES } : {};
    app.post(path, options, async (request, reply) => {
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
      try {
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
          const digest = companionGoalMigrationDigest(manifest);
          const companion = await deps.h2h.sessions.ensure(actor);
          const target = {
            ...actor,
            goalId: manifest.goalId,
            sessionId: companion.sessionId,
            worker: deps.workerAuthority
          };
          await companionDestination(deps.pool, target);
          // A pre-existing goal outside this migration cannot be overwritten or adopted by its UUID.
          const existing = await deps.pool.query(
            'SELECT id FROM session_goals WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM companion_goal_migrations WHERE goal_id=$1)',
            [manifest.goalId]
          );
          if (existing.rows.length)
            throw new CompanionResidencyError('companion_goal_identity_conflict');
          await deps.pool.query(
            `INSERT INTO companion_goal_migrations
            (goal_id,account_id,device_id,tenant_id,user_id,session_id,digest,manifest,settings_revision,model_id,worker_authority)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(goal_id) DO UPDATE SET digest=excluded.digest,manifest=excluded.manifest,
              worker_authority=excluded.worker_authority,settings_revision=excluded.settings_revision,model_id=excluded.model_id,context_token=NULL,prepared_at=now()
            WHERE companion_goal_migrations.account_id=excluded.account_id AND companion_goal_migrations.device_id=excluded.device_id
              AND companion_goal_migrations.user_id=excluded.user_id AND companion_goal_migrations.tenant_id=excluded.tenant_id
              AND companion_goal_migrations.session_id=excluded.session_id AND companion_goal_migrations.state='prepared'
              AND (companion_goal_migrations.worker_authority IS NULL OR companion_goal_migrations.worker_authority=excluded.worker_authority)
              AND (companion_goal_migrations.digest<>excluded.digest OR companion_goal_migrations.worker_authority IS NULL)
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
              policy.modelId,
              deps.workerAuthority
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
            saved.user_id !== actor.userId ||
            saved.tenant_id !== actor.tenantId ||
            saved.session_id !== companion.sessionId ||
            saved.worker_authority !== deps.workerAuthority ||
            saved.digest !== digest
          )
            throw new CompanionResidencyError('companion_goal_migration_conflict');
          return {
            goalId: manifest.goalId,
            digest,
            sessionId: saved.session_id,
            state: saved.state === 'active' ? 'active' : 'prepared',
            modelId: saved.model_id,
            workerAuthority: deps.workerAuthority,
            handoffVersion: 1
          };
        }
        const input = z
          .strictObject({
            goalId: z.uuidv7(),
            digest: z.string().regex(/^[a-f0-9]{64}$/),
            workerAuthority: z.string().min(1).max(200).optional(),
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
        if (
          (input.workerAuthority !== undefined && input.workerAuthority !== deps.workerAuthority) ||
          (row.worker_authority != null && row.worker_authority !== deps.workerAuthority)
        )
          throw new CompanionResidencyError('companion_goal_migration_conflict');
        // Older receipts did not attest the destination's execution owner.
        const attested = row.state === 'active' && row.worker_authority === deps.workerAuthority;
        if (action === 'activate' && !attested) {
          await assertWorker();
          const manifest: CompanionGoalMigration = companionGoalMigrationSchema.parse(row.manifest);
          if (input.sealedRevision !== manifest.sourceRevision + 1)
            throw new CompanionResidencyError('companion_goal_source_not_sealed');
          const target = {
            ...actor,
            goalId: input.goalId,
            sessionId: String(row.session_id),
            worker: deps.workerAuthority,
            accountId: device.accountId,
            deviceId: device.deviceId,
            digest: input.digest
          };
          const destination = await companionDestination(deps.pool, target);
          const record = (await deps.settings.read(device.accountId)).record;
          assertCompanionGoalDestination(manifest, device.accountId, record.settings);
          const currentPolicy = await deps.settings.prepare(device.accountId, record.revision);
          if (!currentPolicy) throw new CompanionResidencyError('companion_cloud_not_authorized');
          // Freeze the sealed source's digest before importing context. A retry may bind a
          // refreshed policy against that same source ceiling and original deadline.
          const sealed = await deps.pool.query(
            `UPDATE companion_goal_migrations SET state='activating',settings_revision=$3,model_id=$4,worker_authority=$5
             WHERE goal_id=$1 AND digest=$2 AND (state IN ('prepared','activating') OR (state='active' AND worker_authority IS NULL))
               AND (worker_authority IS NULL OR worker_authority=$5)
               AND settings_revision<=$3 RETURNING context_token`,
            [
              input.goalId,
              input.digest,
              record.revision,
              currentPolicy.modelId,
              deps.workerAuthority
            ]
          );
          if (!sealed.rows[0])
            throw new CompanionResidencyError('companion_goal_migration_conflict');
          row.context_token = sealed.rows[0].context_token;
          const scope = { tenantId: actor.tenantId, workspaceId: deps.workspaceId };
          const human = { type: 'human' as const, id: actor.userId };
          if (manifest.history) {
            const sessions = destination === 'worker' ? deps.workerSessions : deps.sessions;
            const status = row.context_token
              ? await sessions.submissionStatus(actor.tenantId, actor.userId, row.context_token)
              : null;
            if (!row.context_token || status?.status === 'not_found') {
              const draft = await sessions.createDraft(actor.tenantId, human);
              const assigned = await deps.pool.query(
                `UPDATE companion_goal_migrations SET context_token=$2
                 WHERE goal_id=$1 AND state='activating' AND context_token IS NOT DISTINCT FROM $3`,
                [input.goalId, draft.submissionToken, row.context_token]
              );
              if (!assigned.rowCount)
                throw new CompanionResidencyError('companion_goal_migration_busy');
              row.context_token = draft.submissionToken;
            }
            const context = {
              sessionId: row.session_id,
              submissionToken: row.context_token,
              kind: 'context' as const,
              content: { text: manifest.history }
            };
            let imported = await sessions.submit(scope, human, context);
            // A sibling migration may have just committed the handoff. Reuse the same draft.
            if (
              !imported.ok &&
              imported.code === 'execution_service_conflict' &&
              destination === 'api' &&
              (await companionDestination(deps.pool, target)) === 'worker'
            )
              imported = await deps.workerSessions.submit(scope, human, context);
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
              modelId: currentPolicy.modelId,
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
          await activateCompanionDestination(deps.pool, target);
          row.worker_authority = deps.workerAuthority;
          row.state = 'active';
        }
        return {
          goalId: input.goalId,
          digest: row.digest,
          sessionId: row.session_id,
          state:
            row.state === 'active' && row.worker_authority === deps.workerAuthority
              ? 'active'
              : 'prepared',
          workerAuthority: deps.workerAuthority,
          handoffVersion: 1
        };
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply.code(400).send({ error: { code: 'companion_migration_invalid' } });
        if (error instanceof CompanionSettingsError)
          return reply.code(error.status).send({ error: { code: error.code } });
        if (error instanceof CompanionResidencyError)
          return reply.code(409).send({ error: { code: error.code } });
        throw error;
      }
    });
  }
}
