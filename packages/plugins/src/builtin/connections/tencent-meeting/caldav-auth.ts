import { z } from 'zod';
import { credentialKey } from '@keeco/credentials';
import { newEntityId } from '@keeco/ids';
import { systemCalendarEvent } from '@keeco/contracts';
import type { CalendarAuthOptions } from '../feishu/oauth.js';
import { caldavLogin, caldavProviders, type CaldavProvider, type CaldavApi } from './caldav-api.js';

export type CaldavAuthOptions = Omit<CalendarAuthOptions, 'localOrigin'> & { api?: CaldavApi };
/** Calendar-specific passwords are supplied explicitly; no client cache or OS account credential scraping. */
export function createCaldavAuth(options: CaldavAuthOptions, provider: CaldavProvider) {
  const connectorId = `${provider}-calendar`,
    { label } = caldavProviders[provider];
  let closed = false;
  const failure = () =>
    Object.assign(new Error(`${label}日历连接不可用，请重新连接`), { statusCode: 409 });
  async function actorFor(accountId: string) {
    const actor = await options.actor();
    if (closed || !actor || actor.accountId !== accountId) throw failure();
    return actor;
  }
  async function list(actor: Awaited<ReturnType<typeof actorFor>>) {
    return (await options.connections.listServices(actor.tenantId, actor.userId)).filter(
      (item) =>
        item.connectorId === connectorId &&
        item.ownerAccountId === actor.accountId &&
        item.status !== 'revoked'
    );
  }
  return {
    async status(accountId: string) {
      const actor = await actorFor(accountId),
        available = await list(actor);
      await actorFor(accountId);
      return {
        connections: available.map((item) => ({
          id: item.connectionId,
          label: item.accountLabel,
          status: item.status
        }))
      };
    },
    async connect(accountId: string, input: unknown, connectionId?: string) {
      const parsed = caldavLogin.safeParse(input);
      if (!parsed.success)
        throw Object.assign(new Error('请检查日历同步账号和密码'), { statusCode: 400 });
      const actor = await actorFor(accountId);
      let id: string | undefined;
      // Shared encrypted-store lock serializes connect/retry for this account and provider.
      // An installed same-user connection survives a response loss and is renewed in place.
      await options.store.modifyRecord(
        actor.tenantId,
        credentialKey(`meeting-agenda-${provider}`, accountId),
        async () => {
          await actorFor(accountId);
          const available = await list(actor);
          const previous = connectionId
            ? available.find((item) => item.connectionId === connectionId)
            : available.find((item) => item.accountLabel === parsed.data.username);
          if (connectionId && !previous) throw failure();
          if (previous) {
            await options.connections.updateCredential(
              actor.tenantId,
              actor.userId,
              previous.connectionId,
              parsed.data,
              'app-password'
            );
            id = previous.connectionId;
          } else {
            id = newEntityId();
            await options.connections.connect({
              ...actor,
              connectorId,
              visibility: 'personal',
              reservedConnectionId: id,
              authorizationMethod: 'app-password',
              account: parsed.data
            });
          }
          await actorFor(accountId);
          return { connectionId: id };
        }
      );
      return { connectionId: id! };
    },
    async calendars(accountId: string, connectionId: string) {
      const actor = await actorFor(accountId);
      const result = await options.connections.invoke(
        actor.tenantId,
        actor.userId,
        { connectorId, connectionId, operations: ['list-calendars'] },
        'list-calendars',
        {}
      );
      await actorFor(accountId);
      return z
        .object({ calendars: z.array(z.object({ id: z.string(), title: z.string() })).max(128) })
        .parse(result);
    },
    async read(
      accountId: string,
      connectionId: string,
      calendarId: string,
      from: string,
      to: string
    ) {
      const actor = await actorFor(accountId);
      const result = await options.connections.invoke(
        actor.tenantId,
        actor.userId,
        { connectorId, connectionId, operations: ['read-events'] },
        'read-events',
        { calendarId, from, to }
      );
      await actorFor(accountId);
      return z
        .object({
          events: z.array(systemCalendarEvent).max(5000),
          cancelledIds: z.array(z.string().min(1).max(1024)).max(5000)
        })
        .parse(result);
    },
    async assertConnection(accountId: string, connectionId: string) {
      const actor = await actorFor(accountId);
      const item = (await list(actor)).find((entry) => entry.connectionId === connectionId);
      if (!item || item.status !== 'active' || !item.grantedOperations.includes('read-events'))
        throw failure();
      await actorFor(accountId);
    },
    async disconnect(accountId: string, connectionId: string) {
      const actor = await actorFor(accountId);
      if (!(await list(actor)).some((item) => item.connectionId === connectionId)) throw failure();
      await options.connections.disconnect(actor.tenantId, actor.userId, connectionId);
    },
    dispose() {
      closed = true;
    }
  };
}
export type CaldavAuth = ReturnType<typeof createCaldavAuth>;
