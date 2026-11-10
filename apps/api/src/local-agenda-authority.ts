import { agendaEventMutationSchema } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import { SqliteAppStoreLegacyInventory } from '@keeco/app-store';
import { findNativeAgendaApplication, type AppStoreServices } from '@keeco/plugins/composition';
import type {
  AgendaInvocation,
  AgendaServiceOptions,
  AgendaStore
} from '@keeco/plugins/builtin/meeting-agenda';
import type { Principal } from '@keeco/contracts';
import type { AuthorizationPortService, ResourceEvaluator } from '@keeco/identity';
import { SqliteOwnerError, type SqliteDatabase } from '@keeco/storage';

const failure = (statusCode: number, message: string, code: string) =>
  Object.assign(new Error(message), { statusCode, agendaPublicMessage: message, code });
/** Actual desktop owner composition; no HTTP/agent context can be reconstructed from a subject ID. */
export async function localAgendaAuthority(options: {
  policy?<T>(ownerId: string, capability: string, task: () => Promise<T>): Promise<T>;
  /** Same installed-source authority used by externalCalendars. Holds the
   * original invocation's installation/calendar scope through the sync commit.
   * This is not a legacy source mapper or permission inferred from a source ID. */
  withInstalledSource?<T>(
    invocation: AgendaInvocation,
    ownerId: string,
    sourceId: string,
    task: () => Promise<T>
  ): Promise<T>;
  database: SqliteDatabase;
  store: AgendaStore;
  appStore: AppStoreServices;
  authorization: Pick<AuthorizationPortService, 'authorize'>;
  owner: () => Promise<{
    ownerId: string;
    deviceId: string;
    tenantId: string;
    userId: string;
  } | null>;
}): Promise<Pick<AgendaServiceOptions, 'admission'> & { evaluator: ResourceEvaluator }> {
  const owner = await options.owner();
  if (!owner) throw new Error('local_owner_required');
  const scope = { kind: 'local-owner' as const, id: owner.ownerId };
  const mapping = await findNativeAgendaApplication(options.appStore.catalog, scope);
  if (!mapping?.source) throw new Error('app_store_source_drift');
  const itemId = mapping.item.id;
  const inventory = new SqliteAppStoreLegacyInventory(options.database);
  await inventory.capture(scope, itemId, {
    sources: (await options.store.sources(owner.ownerId)).map((s) => s.id),
    events: (await options.store.events(owner.ownerId)).map((e) => ({
      id: e.id,
      sourceId: e.sourceId
    })),
    projectId: await options.store.projectId(owner.ownerId)
  });
  const matches = async (principal: Principal) => {
    const current = await options.owner();
    return (
      principal.kind === 'local-owner' &&
      current &&
      principal.ownerId === owner.ownerId &&
      current.ownerId === owner.ownerId &&
      principal.deviceId === current.deviceId &&
      principal.scope.tenantId === current.tenantId &&
      principal.scope.userId === current.userId
    );
  };
  return {
    evaluator: {
      authority: 'device',
      async evaluate(request) {
        const decisionId = newEntityId();
        if (
          request.resource.type !== 'agenda' ||
          request.resource.id !== owner.ownerId ||
          request.action !== 'application.invoke' ||
          !(await matches(request.principal))
        )
          return { effect: 'deny', decisionId, reason: 'agenda_owner_required' };
        return {
          effect: 'allow',
          decisionId,
          policyVersion: 'agenda-local-owner-v1',
          expiresAt: null,
          obligations: [{ kind: 'audit' }]
        };
      }
    },
    async admission(invocation, operation, args, action) {
      try {
        const principal = invocation.principal;
        if (args[0] !== owner.ownerId)
          throw failure(403, '当前设备无权访问此日程。', 'agenda_owner_required');
        const resourceScope =
          principal.kind === 'agent-run'
            ? principal.scope
            : 'scope' in principal
              ? principal.scope
              : null;
        if (!resourceScope) throw failure(403, '日程调用缺少受信主体。', 'agenda_owner_required');
        const decision = await options.authorization.authorize({
          principal,
          action: 'application.invoke',
          resource: { type: 'agenda', id: owner.ownerId, scope: resourceScope },
          context: invocation.kind === 'agent' ? invocation.context : { operation }
        });
        if (decision.effect !== 'allow')
          throw failure(403, '日程访问未获授权。', 'agenda_permission_denied');
        const mutation =
          operation === 'mutateEvent' ? agendaEventMutationSchema.safeParse(args[3]) : null;
        if (mutation && !mutation.success)
          throw failure(400, '日程修改参数无效。', 'agenda_input_invalid');
        const writeCapability = mutation?.success
          ? `agenda.events.${mutation.data.kind}`
          : undefined;
        const personalWrite =
          mutation?.success &&
          typeof args[1] === 'string' &&
          (await options.store.sources(owner.ownerId)).some(
            (source) => source.id === args[1] && source.provider === 'keeco'
          );
        const admitted = await options.appStore.agendaHost?.admitted(writeCapability);
        if (admitted) {
          const installedSync =
            operation === 'syncCalendar' &&
            options.policy &&
            options.withInstalledSource &&
            typeof args[1] === 'string' &&
            !(await options.store.sources(owner.ownerId)).some((source) => source.id === args[1]);
          // This only admits enumeration. The service routes every selected
          // calendar back through syncCalendar and its exact source guard.
          const installedBatch =
            operation === 'syncCalendars' && options.policy && options.withInstalledSource;
          const installedWrite =
            operation === 'mutateEvent' &&
            invocation.kind === 'agent' &&
            ['agenda.events.update', 'agenda.events.delete'].includes(
              invocation.context.capabilityId ?? ''
            ) &&
            options.policy &&
            options.withInstalledSource &&
            typeof args[1] === 'string' &&
            !(await options.store.sources(owner.ownerId)).some((source) => source.id === args[1]);
          if (
            ![
              'snapshot',
              'sessionMeeting',
              'personalEventPair',
              'available',
              'project',
              'createPersonalEvent',
              'dismiss',
              'due',
              'syncReminders',
              'parseInvitation',
              'saveInvitation'
            ].includes(operation) &&
            !installedSync &&
            !installedBatch &&
            !installedWrite &&
            !personalWrite
          )
            throw failure(503, '此日程能力尚未接通应用授权。', 'agenda_operation_unavailable');
          const guard = options.appStore.installations.withUseCommitGuard;
          if (!guard) throw failure(503, '日程宿主暂不可用。', 'agenda_host_unavailable');
          return (await guard.call(
            options.appStore.installations,
            admitted.installation,
            admitted.scope,
            async () => {
              if (!(await options.appStore.agendaHost?.admitted()))
                throw failure(
                  409,
                  '日程暂不可用，请在应用商店查看状态或重试。',
                  'agenda_installation_required'
                );
              const execute = () => {
                const consume = () =>
                  invocation.kind === 'agent' ? invocation.withCommitGuard(action) : action();
                return installedSync || installedWrite
                  ? options.withInstalledSource!(
                      invocation,
                      owner.ownerId,
                      args[1] as string,
                      consume
                    )
                  : consume();
              };
              const permission = personalWrite
                ? writeCapability!
                : installedWrite && invocation.kind === 'agent'
                  ? invocation.context.capabilityId!
                  : ['createPersonalEvent', 'dismiss', 'saveInvitation'].includes(operation)
                    ? 'agenda.events.create'
                    : 'agenda.events.read';
              return options.policy
                ? options.policy(owner.ownerId, permission, execute)
                : execute();
            }
          )) as ReturnType<typeof action>;
        }
        const legacy = await inventory.read(scope, itemId);
        if (invocation.kind !== 'human' || legacy?.phase !== 'retained')
          throw failure(
            409,
            '日程暂不可用，请在应用商店查看状态或重试。',
            'agenda_installation_required'
          );
        const retained = new Set(legacy.facts.sources);
        const event =
          typeof args[1] === 'string'
            ? (await options.store.events(owner.ownerId)).find((e) => e.id === args[1])
            : null;
        const allowed =
          ['snapshot', 'available', 'due'].includes(operation) ||
          (operation === 'project' && !!legacy.facts.projectId) ||
          (['syncCalendar', 'setEnabled', 'createEvent', 'ingest'].includes(operation) &&
            retained.has(String(args[1]))) ||
          (['dismiss', 'join', 'openMeeting', 'prepareMeeting', 'launchMeeting'].includes(
            operation
          ) &&
            !!event &&
            retained.has(event.sourceId));
        if (!allowed)
          throw failure(409, '此日程操作尚未准备完成。', 'agenda_installation_required');
        return await options.database.withCommitGuard(
          [
            {
              sql: "SELECT id FROM store_legacy_migrations WHERE owner_kind='local-owner' AND owner_id=? AND item_id=? AND phase='retained'",
              params: [owner.ownerId, itemId],
              expectRows: 1
            }
          ],
          () =>
            options.policy
              ? options.policy(
                  owner.ownerId,
                  ['createEvent', 'ingest', 'dismiss'].includes(operation)
                    ? 'agenda.events.create'
                    : 'agenda.events.read',
                  action
                )
              : action()
        );
      } catch (error) {
        if (error instanceof SqliteOwnerError && error.code === 'sqlite_compare_and_swap_failed')
          throw failure(
            409,
            '日程状态或权限已变更，请重新打开后重试。',
            'agenda_admission_changed'
          );
        throw error;
      }
    }
  };
}
