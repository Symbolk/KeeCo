import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { credentialKey } from '@keeco/credentials';
import { ConnectorInvokeError, type ConnectorAdapter } from '@keeco/connections';
import { systemCalendarEvent } from '@keeco/contracts';
import type { CalendarAuthOptions } from '../feishu/oauth.js';
import type { CalendarCliDriver } from './calendar-cli-driver.js';

export type CalendarCliAuthOptions = Omit<CalendarAuthOptions, 'localOrigin'> & {
  driver: CalendarCliDriver;
};

const credential = z.object({
  accountId: z.string().uuidv7(),
  profileId: z.string().uuidv7(),
  openId: z.string(),
  label: z.string()
});
const recordSchema = z.object({
  profileId: z.string().uuidv7(),
  phase: z.enum(['pending', 'connected', 'failed', 'cancelled']),
  error: z.string().max(200).optional(),
  connectionId: z.string().uuidv7().optional()
});
export function createCalendarCliAuth(
  options: CalendarCliAuthOptions,
  provider: { connectorId: string; label: string; key: string; calendarId: string }
) {
  const { connectorId, label } = provider;
  const fail = (message: string) =>
    Object.assign(new ConnectorInvokeError(`${connectorId}_unavailable`, message), {
      statusCode: 409
    });
  let closed = false;
  const flights = new Map<
    string,
    { controller: AbortController; url?: string; work: Promise<void> }
  >();
  const connecting = new Set<string>();
  const keyFor = (accountId: string) => credentialKey(provider.key, accountId);
  async function actorFor(accountId: string) {
    const actor = await options.actor();
    if (closed || !actor || actor.accountId !== accountId) throw fail(`当前账号无法连接${label}。`);
    return actor;
  }
  async function connections(accountId: string) {
    const actor = await actorFor(accountId);
    const values = await options.connections.listServices(actor.tenantId, actor.userId);
    await actorFor(accountId);
    return values.filter(
      (item) =>
        item.connectorId === connectorId &&
        item.ownerAccountId === accountId &&
        item.status !== 'revoked'
    );
  }
  async function assertConnection(accountId: string, id: string) {
    if (
      !(await connections(accountId)).some(
        (item) =>
          item.connectionId === id &&
          item.status === 'active' &&
          item.grantedOperations.includes('read-events')
      )
    )
      throw fail(`${label}连接已断开，请重新授权。`);
  }
  const adapter: ConnectorAdapter = {
    id: connectorId,
    title: `${label}`,
    operations: [{ id: 'read-events', title: '读取会议日程', effect: 'none', timeoutMs: 180000 }],
    async connect(input) {
      const value = credential.parse(input);
      await actorFor(value.accountId);
      if (!connecting.has(value.profileId)) throw fail(`需要完成本次${label}授权。`);
      const identity = await options.driver.identity(value.accountId, value.profileId);
      if (identity.openId !== value.openId) throw fail(`${label}账号不一致，请重新授权。`);
      return value;
    },
    accountLabel: (input) => credential.parse(input).label,
    async refresh() {
      return { kind: 'expired' };
    },
    async invoke(operation, input, request, context) {
      if (operation !== 'read-events') throw fail(`不支持该${label}操作。`);
      const value = credential.parse(input);
      const range = z
        .object({ from: z.iso.datetime(), to: z.iso.datetime() })
        .strict()
        .refine(
          (v) =>
            Date.parse(v.to) > Date.parse(v.from) &&
            Date.parse(v.to) - Date.parse(v.from) <= 31 * 86400000
        )
        .parse(request);
      if (!context.authority || context.authority.accountId !== value.accountId)
        throw fail(`${label}连接不属于当前账号。`);
      await actorFor(value.accountId);
      await context.authority.revalidate();
      const signal = context.signal
        ? AbortSignal.any([context.signal, context.authority.lifetime])
        : context.authority.lifetime;
      const identity = await options.driver.identity(value.accountId, value.profileId, signal);
      if (identity.openId !== value.openId) throw fail(`${label}账号已变化，请重新授权。`);
      const result = await options.driver.read(
        value.accountId,
        value.profileId,
        range.from,
        range.to,
        signal
      );
      await actorFor(value.accountId);
      await context.authority.revalidate();
      return result;
    }
  };
  async function status(accountId: string) {
    const actor = await actorFor(accountId);
    const record = recordSchema.safeParse(
      await options.store.readRecord(actor.tenantId, keyFor(accountId))
    );
    const flight = flights.get(accountId);
    const list = await connections(accountId);
    return {
      available: options.driver.available,
      phase: flight
        ? ('pending' as const)
        : list.length
          ? ('connected' as const)
          : record.success && ['pending', 'failed'].includes(record.data.phase)
            ? ('failed' as const)
            : ('idle' as const),
      ...(flight?.url ? { authorizeUrl: flight.url } : {}),
      ...(!flight && record.success && record.data.phase === 'failed' && record.data.error
        ? { error: record.data.error }
        : {}),
      connections: list.map((item) => ({
        id: item.connectionId,
        label: item.accountLabel,
        status: item.status
      }))
    };
  }
  return {
    adapter,
    status,
    assertConnection,
    async begin(accountId: string) {
      const actor = await actorFor(accountId);
      if (!options.driver.available) throw fail('当前设备尚未支持直接授权。');
      if (flights.has(accountId)) return status(accountId);
      if ((await connections(accountId)).length) throw fail(`请先断开原${label}连接。`);
      if (flights.has(accountId)) return status(accountId);
      const profileId = newEntityId();
      const controller = new AbortController();
      // Install the flight before asynchronous work; duplicate clicks share one authorization.
      const flight = { controller, work: Promise.resolve() } as {
        controller: AbortController;
        url?: string;
        work: Promise<void>;
      };
      flights.set(accountId, flight);
      flight.work = (async () => {
        await options.store.modifyRecord(actor.tenantId, keyFor(accountId), async (raw) => {
          const old = recordSchema.safeParse(raw);
          if (old.success && old.data.phase !== 'connected')
            await options.driver.remove(accountId, old.data.profileId);
          return { profileId, phase: 'pending' };
        });
        await options.driver.login(accountId, profileId, controller.signal, (url) => {
          flight.url = url;
        });
        const identity = await options.driver.identity(accountId, profileId, controller.signal);
        await actorFor(accountId);
        await options.store.modifyRecord(actor.tenantId, keyFor(accountId), async (raw) => {
          const current = recordSchema.parse(raw);
          if (
            controller.signal.aborted ||
            current.profileId !== profileId ||
            current.phase !== 'pending'
          )
            throw fail('授权已取消。');
          connecting.add(profileId);
          try {
            await options.connections.connect({
              ...actor,
              connectorId,
              visibility: 'personal',
              reservedConnectionId: profileId,
              authorizationMethod: 'provider-authorization',
              account: { accountId, profileId, ...identity }
            });
          } finally {
            connecting.delete(profileId);
          }
          return { profileId, phase: 'connected', connectionId: profileId };
        });
      })()
        .catch(async (cause: unknown) => {
          const publicError = z
            .object({ calendarCliPublicMessage: z.string().max(200) })
            .safeParse(cause);
          await options.store
            .modifyRecord(actor.tenantId, keyFor(accountId), async (raw) => {
              const current = recordSchema.safeParse(raw);
              if (
                current.success &&
                current.data.profileId === profileId &&
                current.data.phase !== 'connected'
              )
                return {
                  profileId,
                  phase: 'failed',
                  ...(publicError.success
                    ? { error: publicError.data.calendarCliPublicMessage }
                    : {})
                };
              return undefined;
            })
            .catch(() => {});
          await options.driver.remove(accountId, profileId).catch(() => {});
        })
        .finally(() => {
          if (flights.get(accountId) === flight) flights.delete(accountId);
        });
      return status(accountId);
    },
    async cancel(accountId: string) {
      await actorFor(accountId);
      const flight = flights.get(accountId);
      if (flight) {
        flight.controller.abort();
        await flight.work;
      }
      return status(accountId);
    },
    async calendars(accountId: string, connectionId: string) {
      await assertConnection(accountId, connectionId);
      return { calendars: [{ id: provider.calendarId, title: `${label}` }] };
    },
    async read(
      accountId: string,
      connectionId: string,
      calendarId: string,
      from: string,
      to: string
    ) {
      const actor = await actorFor(accountId);
      if (calendarId !== provider.calendarId) throw fail(`${label}来源无效。`);
      const result = await options.connections.invoke(
        actor.tenantId,
        actor.userId,
        { connectorId, connectionId, operations: ['read-events'] },
        'read-events',
        { from, to }
      );
      await actorFor(accountId);
      return z
        .object({
          events: z.array(systemCalendarEvent).max(5000),
          cancelledIds: z.array(z.string()).max(5000)
        })
        .parse(result);
    },
    async disconnect(accountId: string, connectionId: string) {
      const actor = await actorFor(accountId);
      if (!(await connections(accountId)).some((item) => item.connectionId === connectionId))
        throw fail(`${label}连接不属于当前账号。`);
      await options.connections.disconnect(actor.tenantId, actor.userId, connectionId);
      // Profile IDs are backend-reserved connection IDs, never renderer paths.
      await options.driver.remove(accountId, connectionId);
    },
    async dispose() {
      closed = true;
      const work = [...flights.values()];
      for (const flight of work) flight.controller.abort();
      await Promise.allSettled(work.map((flight) => flight.work));
    }
  };
}
export type CalendarCliAuth = ReturnType<typeof createCalendarCliAuth>;
