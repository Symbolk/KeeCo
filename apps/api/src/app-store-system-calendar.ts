import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppStoreError, type AppStoreInstallations } from '@keeco/app-store';
import {
  appStoreIdParamsSchema,
  appStoreEmptyInputSchema,
  systemCalendarRequest,
  type Principal,
  type SystemCalendarPort,
  type SystemCalendarRequest
} from '@keeco/contracts';
import { createSystemCalendarSource, type AppStoreOsHost } from '@keeco/plugins/composition';

/** Human application calls use the authenticated local owner and original domain
 * policy. Agent calls must enter through their original Run; this route accepts no pins. */
export function installedSystemCalendar(options: {
  host: AppStoreOsHost;
  installations: AppStoreInstallations;
  port: SystemCalendarPort;
  authorize<T>(
    principal: Principal,
    request: SystemCalendarRequest,
    task: () => Promise<T>
  ): Promise<T>;
}) {
  return async (principal: Principal, installationId: string, input: SystemCalendarRequest) => {
    const request = systemCalendarRequest.parse(input);
    if (principal.kind !== 'local-owner') throw new AppStoreError('app_store_forbidden');
    const owner = { kind: 'local-owner' as const, id: principal.ownerId };
    const facts = await options.host.resolve(owner, installationId);
    const guard = options.installations.withUseCommitGuard;
    if (!guard) throw new AppStoreError('app_store_host_unavailable');
    const revalidate = async () => {
      const current = await options.host.resolve(owner, installationId, facts.revision.id);
      if (current.revision.id !== facts.revision.id)
        throw new AppStoreError('app_store_operation_stale');
      await options.authorize(principal, request, async () => {});
    };
    return options.authorize(principal, request, () =>
      guard.call(options.installations, facts.installation, facts.scope, async () => {
        const source = createSystemCalendarSource({ host: options.port, revalidate });
        switch (request.action) {
          case 'status':
            return { permission: await source.status() };
          case 'authorize':
            return { permission: await source.requestAccess() };
          case 'list':
            return { permission: 'granted', calendars: await source.list() };
          case 'read': {
            // Pagination belongs to the trusted host adapter; HTTP callers cannot replay cursors.
            if (request.cursor) throw new AppStoreError('app_store_invalid');
            return { permission: 'granted', events: await source.read(request) };
          }
        }
      })
    );
  };
}

export function registerInstalledSystemCalendarRoutes(
  app: FastifyInstance,
  options: {
    principalOf(request: FastifyRequest): Principal | null;
    invoke: ReturnType<typeof installedSystemCalendar>;
  }
) {
  app.post('/api/v1/app-store/installations/:id/system-calendar', async (request, reply) => {
    let validated = false;
    try {
      const principal = options.principalOf(request);
      if (!principal || principal.kind !== 'local-owner')
        throw new AppStoreError('app_store_unauthenticated');
      appStoreEmptyInputSchema.parse(request.query);
      const { id } = appStoreIdParamsSchema.parse(request.params);
      const input = systemCalendarRequest.parse(request.body);
      validated = true;
      return await options.invoke(principal, id, input);
    } catch (error) {
      const calendarCode =
        error instanceof Error &&
        /^system_calendar_(denied|restricted|not-determined|unavailable)$/.test(error.message)
          ? error.message
          : null;
      const code =
        error instanceof ZodError && !validated
          ? 'app_store_invalid'
          : error instanceof AppStoreError
            ? error.code
            : error instanceof Error &&
                'applicationCapability' in error &&
                error.applicationCapability === 'agenda.events.read' &&
                'statusCode' in error &&
                error.statusCode === 403
              ? 'app_store_forbidden'
              : (calendarCode ?? 'app_store_host_unavailable');
      const status =
        code === 'app_store_invalid'
          ? 400
          : code === 'app_store_unauthenticated'
            ? 401
            : code === 'app_store_forbidden' || code === 'app_store_admission_denied'
              ? 403
              : code === 'app_store_not_found'
                ? 404
                : code.endsWith('unavailable')
                  ? 503
                  : 409;
      return reply.code(status).send({ error: { code } });
    }
  });
}
