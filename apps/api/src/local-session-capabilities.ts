import type { FastifyInstance } from 'fastify';
import type { Context } from '@keeco/cordis';
import type { SqliteDatabase } from '@keeco/storage';
import type { ArtifactService } from '@keeco/artifacts';
import type { DocumentStore } from '@keeco/document';
import {
  SessionResources,
  SessionDelivery,
  createArtifactExportChannel,
  type SessionDeliveryStore,
  SessionDelegation,
  SessionDelegationPump,
  SessionFork,
  SessionParticipants,
  SessionGoalContinuation,
  type SessionStore,
  type SessionAdmissionStore,
  type SessionDelegationStore,
  type SessionService,
  type SessionExecutionPort,
  type SessionResourceStore,
  type SessionGoalStore
} from '@keeco/plugins/builtin/sessions';
import {
  createGenuiPlugin,
  SqliteGenuiStore,
  createGenuiActionHandlers
} from '@keeco/plugins/builtin/interactions';
import {
  SessionResourceAuthority,
  createGoalCompletionPreflight,
  DocumentStoreRevisionSource,
  SessionArtifacts,
  SqliteOfficeCallEvidenceSource
} from '@keeco/execution-plane';
import { registerGenuiRoutes } from './genui.js';
import { registerSessionMemberRoutes } from './session-members.js';
import { registerSessionSurfaceRoutes } from './session-surfaces.js';
import { registerSessionGoalRoutes } from './session-goals.js';
import { registerSessionMemoryPortRoutes } from './session-memory.js';
import { createSessionDocumentChangePort } from './session-document-changes.js';
import { SqliteSessionMemoryStore } from './local-session-memory.js';

/** Same Session/GenUI services and HTTP adapters as the PostgreSQL root. */
export async function openLocalSessionCapabilities(options: {
  app: FastifyInstance;
  context: Context;
  db: SqliteDatabase;
  store: SessionStore & SessionGoalStore;
  admission: SessionAdmissionStore;
  delegations: SessionDelegationStore;
  resourceStore: SessionResourceStore & SessionDeliveryStore;
  sessions: SessionService;
  execution: SessionExecutionPort;
  artifacts: ArtifactService;
  documents?: DocumentStore;
  workspaceId: string;
  budgetReservations?: import('@keeco/quota').BudgetReservationStore;
  remote?: import('@keeco/session').SessionRemoteDelegationPort;
  kick(): void;
}) {
  const { app, db, context, store, workspaceId } = options;
  registerSessionMemoryPortRoutes(app, {
    store: await SqliteSessionMemoryStore.open(db),
    resolveActor: (request) => request.localActor
  });
  const fiber = context.plugin(createGenuiPlugin());
  await fiber;
  app.addHook('onClose', () => fiber.dispose());
  const surfaces = await SqliteGenuiStore.open(db);
  const authority = new SessionResourceAuthority({
    artifacts: options.artifacts,
    ...(options.documents ? { documents: new DocumentStoreRevisionSource(options.documents) } : {})
  });
  const delivery = new SessionDelivery({
    store,
    deliveries: options.resourceStore,
    authority,
    channels: new Map([
      [
        'export',
        createArtifactExportChannel({
          authority,
          artifacts: {
            put: async (input) => {
              const { record } = await options.artifacts.put(input);
              if (record.digest === null || record.status !== 'available')
                throw new Error('delivery_artifact_unavailable');
              return { record: { id: record.id, digest: record.digest, status: record.status } };
            }
          }
        })
      ]
    ])
  });
  const resources = new SessionResources({
    store,
    resources: options.resourceStore,
    authority
  });
  const delegations = new SessionDelegation({
    store,
    delegations: options.delegations,
    admission: options.admission,
    sessions: options.sessions,
    execution: options.execution,
    ...(options.remote ? { remote: options.remote } : {})
  });
  const fork = new SessionFork({ store });
  const goals = new SessionGoalContinuation({
    store, goals: store, sessions: options.sessions,
    capturePolicy: (scope, actor, sessionId) => context.h2h.execution.captureGoal(
      { tenantId: scope.tenantId, userId: actor.id }, sessionId
    )
  });
  const pump = new SessionDelegationPump({
    delegations,
    store: options.delegations,
    workspaceId,
    onError: (sessionId, error) =>
      app.log.warn({ err: error, sessionId }, 'session delegation recovery failed')
  });
  const genui = context.genui;
  genui.interactions.bind({ questions: delegations });
  genui.bindSession({
    store,
    surfaces,
    provenance: async (scope, sessionId, callId) => {
      const row = (
        await db.query(
          `SELECT r.input FROM agent_runs r WHERE r.tenant_id=? AND r.session_id=? AND (
        EXISTS(SELECT 1 FROM agent_calls c WHERE c.run_id=r.id AND c.id=?) OR
        EXISTS(SELECT 1 FROM agent_call_correlations c WHERE c.run_id=r.id AND c.call_id=?))`,
          [scope.tenantId, sessionId, callId, callId]
        )
      ).rows[0];
      const value = row
        ? (JSON.parse(String(row.input)) as {
            sessionContext?: { sourceInputSeq?: number; answeringInputSeq?: number };
          })
        : null;
      const origin = value?.sessionContext;
      return origin?.sourceInputSeq
        ? {
            sourceInputSeq: origin.sourceInputSeq,
            ...(origin.answeringInputSeq ? { answeringInputSeq: origin.answeringInputSeq } : {})
          }
        : null;
    },
    handlers: createGenuiActionHandlers({
      sessions: options.sessions,
      questions: delegations,
      store,
      resources,
      fork,
      delivery: () => delivery,
      ...(options.documents
        ? { documents: createSessionDocumentChangePort(options.documents) }
        : {}),
      workspaceId
    })
  });
  const resolveActor = (request: import('fastify').FastifyRequest) => request.localActor;
  registerGenuiRoutes(app, { genui, workspaceId, resolveActor });
  registerSessionMemberRoutes(app, {
    genui,
    participants: new SessionParticipants({ store }),
    fork,
    delegation: delegations,
    workspaceId,
    resolveActor
  });
  registerSessionSurfaceRoutes(app, { resources, delivery, workspaceId, resolveActor });
  registerSessionGoalRoutes(app, {
    goals,
    ...(options.budgetReservations ? { budgetReservations: options.budgetReservations } : {}),
    admission: options.admission,
    workspaceId,
    resolveActor,
    kick: options.kick
  });
  return {
    goalCompletionPreflight: createGoalCompletionPreflight({
      admission: options.admission,
      goals: store
    }),
    surfaces,
    resources,
    delivery,
    delegations,
    genui,
    artifacts: new SessionArtifacts(resources, authority, new SqliteOfficeCallEvidenceSource(db)),
    async recover() {
      await pump.pump();
      await goals.wakeDue(50);
      await delivery.recoverPending(50);
      await genui.recoverPending(100);
    }
  };
}
