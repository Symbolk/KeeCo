import { mobilePersonalPayloads } from '@keeco/contracts/mobile-native-bridge';
import {
  PersonalContactRepository,
  personalContactsMigration,
  type ContactRow
} from '@keeco/plugins/builtin/directory/personal-repository';
import {
  personalApplicationDescription,
  personalApplicationDescriptions
} from '@keeco/plugins/composition/personal-application-history';
import { createSqliteAgendaStore } from '@keeco/plugins/builtin/meeting-agenda/sqlite';
import { personalAgenda } from '@keeco/plugins/builtin/meeting-agenda/personal';
import { NotificationService, SqliteNotificationStore } from '@keeco/notifications/portable';
import { openTrustedBuiltin, type TrustedBuiltinInput } from './trusted-builtin-application.js';
import type { TrustedEntryHandler } from './trusted-engine-core.js';
export async function openTrustedPersonalApplications(input: TrustedBuiltinInput) {
  await input.driver.migrate('personal_contacts', 1, [
    { script: true, sql: personalContactsMigration }
  ]);
  await createSqliteAgendaStore(input.driver);
  await SqliteNotificationStore.open(input.driver);
  const applications = new Map<string, Awaited<ReturnType<typeof openTrustedBuiltin>>>();
  for (const domain of ['directory', 'agenda', 'notifications'] as const) {
    const definition = personalApplicationDescription(domain),
      abi = JSON.parse(definition.artifact).hostABI;
    applications.set(
      domain,
      await openTrustedBuiltin({
        ...input,
        domain,
        destination: definition.item.name,
        definition,
        definitions: personalApplicationDescriptions(domain),
        implementation: abi
      })
    );
  }
  const entries = new Map<string, TrustedEntryHandler>();
  for (const operation of Object.keys(mobilePersonalPayloads).filter(
    (op) => op !== 'account.todos'
  ) as (keyof typeof mobilePersonalPayloads)[])
    entries.set(operation, async (raw) => {
      const parsed = mobilePersonalPayloads[operation].safeParse(raw);
      if (!parsed.success)
        return {
          ok: false,
          status: 400,
          code: 'personal_input_invalid',
          message: '请输入有效的内容。'
        };
      try {
        const domain = operation.startsWith('contact.')
          ? 'directory'
          : operation.startsWith('agenda.')
            ? 'agenda'
            : 'notifications';
        const capability =
          domain === 'directory'
            ? 'directory.' + operation.split('.')[1]!.replace('list', 'read')
            : domain === 'agenda'
              ? 'agenda.events.' +
                (operation === 'agenda.create' || operation === 'agenda.dismiss'
                  ? 'create'
                  : operation === 'agenda.mutate'
                    ? mobilePersonalPayloads['agenda.mutate'].parse(raw).mutation.kind
                    : 'read')
              : operation === 'notification.read'
                ? 'notifications.markRead'
                : 'notifications.read';
        const { owner, driver } = await applications.get(domain)!.admit(capability);
        if (domain === 'directory') {
          const repo = new PersonalContactRepository(
            async (sql, values) =>
              (await driver.query(sql.replace(/\bsubject_id\b/g, 'owner_id'), values))
                .rows as unknown as ContactRow[]
          );
          if (operation === 'contact.list')
            return await repo.list(owner.ownerId, mobilePersonalPayloads[operation].parse(raw));
          if (operation === 'contact.create')
            return {
              contact: await repo.create(
                owner.ownerId,
                mobilePersonalPayloads[operation].parse(raw)
              )
            };
          if (operation === 'contact.update') {
            const { id, ...body } = mobilePersonalPayloads[operation].parse(raw);
            return { contact: await repo.update(owner.ownerId, id, body) };
          }
          const p = mobilePersonalPayloads['contact.delete'].parse(raw);
          return await repo.remove(owner.ownerId, p.id, p.expectedRevision);
        }
        if (domain === 'agenda') {
          const store = await createSqliteAgendaStore(driver),
            service = personalAgenda(store);
          return await store.coordinate(owner.ownerId, async () => {
            if (operation === 'agenda.capabilities')
              return {
                available: true,
                version: '0.1.0',
                manualCreate: true,
                externalSourcesAvailable: false,
                meetingSession: false,
                nativeLaunch: false,
                textParsing: false,
                nativeReminders: 'unavailable'
              };
            if (operation === 'agenda.dismiss') {
              const p = mobilePersonalPayloads['agenda.dismiss'].parse(raw);
              return service.dismiss(owner.ownerId, p.eventId, p.until);
            }
            if (operation === 'agenda.due') {
              const snapshot = await service.snapshot(owner.ownerId),
                now = Date.now();
              return {
                events: snapshot.events.filter(
                  (e) =>
                    !e.allDay &&
                    !e.calendarMissing &&
                    e.status === 'scheduled' &&
                    (!e.endsAt || Date.parse(e.endsAt) > now) &&
                    (!e.dismissedUntil || Date.parse(e.dismissedUntil) <= now) &&
                    ((e.dismissedUntil && now - Date.parse(e.dismissedUntil) < 300000) ||
                      (e.startsAt &&
                        Date.parse(e.startsAt) >= now - 900000 &&
                        Date.parse(e.startsAt) <= now + 300000))
                )
              };
            }
            if (operation === 'agenda.snapshot') return service.snapshot(owner.ownerId);
            if (operation === 'agenda.create') {
              const p = mobilePersonalPayloads[operation].parse(raw);
              return { event: await service.create(owner.ownerId, p.commandKey, p.event) };
            }
            const p = mobilePersonalPayloads['agenda.mutate'].parse(raw);
            return {
              event: await service.mutate(owner.ownerId, p.sourceId, p.eventId, p.mutation),
              synchronization: 'complete'
            };
          });
        }
        const service = new NotificationService(new SqliteNotificationStore(driver));
        const result =
          operation === 'notification.list'
            ? await service.list(
                owner.scope.tenantId,
                owner.scope.userId,
                mobilePersonalPayloads['notification.list'].parse(raw).limit
              )
            : await service.markRead(
                owner.scope.tenantId,
                owner.scope.userId,
                mobilePersonalPayloads['notification.read'].parse(raw).id
              );
        // Native settlement carries the same ISO date representation as HTTP JSON.
        return JSON.parse(JSON.stringify(result));
      } catch (error) {
        const publicError = error instanceof Error && 'statusCode' in error;
        return {
          ok: false,
          status: publicError ? Number(error.statusCode) : 409,
          code: 'personal_application_failed',
          message: publicError ? error.message : '内容或权限已变化，请重新打开后重试。'
        };
      }
    });
  return { entries };
}
