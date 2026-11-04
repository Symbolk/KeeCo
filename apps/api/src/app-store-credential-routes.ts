import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppStoreError } from '@keeco/app-store';
import {
  appStoreCredentialOptionsQuerySchema,
  appStoreCredentialIssueSchema,
  appStoreCredentialOptionsSchema,
  appStoreCredentialReferenceSchema,
  appStoreIdParamsSchema,
  appStoreEmptyInputSchema,
  type Principal
} from '@keeco/contracts';
import type { LocalAppStoreCredentialAuthority } from './app-store-credential-authority.js';

/** The local authentication/origin gate runs before these metadata-only routes. */
export function registerAppStoreCredentialRoutes(
  app: FastifyInstance,
  options: {
    authority: () => LocalAppStoreCredentialAuthority | undefined;
    principalOf(request: FastifyRequest): Principal | null;
  }
) {
  const route = (
    method: 'GET' | 'POST',
    url: string,
    action: (
      authority: LocalAppStoreCredentialAuthority,
      principal: Principal,
      request: FastifyRequest
    ) => Promise<unknown>
  ) => {
    app.route({
      method,
      url: `/api/v1/app-store${url}`,
      handler: async (request, reply) => {
        try {
          const principal = options.principalOf(request);
          if (!principal || principal.kind !== 'local-owner')
            throw new AppStoreError('app_store_unauthenticated');
          const authority = options.authority();
          if (!authority) throw new AppStoreError('app_store_unavailable');
          if (method === 'POST') appStoreEmptyInputSchema.parse(request.query);
          return await action(authority, principal, request);
        } catch (error) {
          const code =
            error instanceof ZodError
              ? 'app_store_invalid'
              : error instanceof AppStoreError
                ? error.code
                : 'app_store_unavailable';
          const status =
            code === 'app_store_invalid'
              ? 400
              : code === 'app_store_unauthenticated'
                ? 401
                : code === 'app_store_forbidden' || code === 'app_store_admission_denied'
                  ? 403
                  : code === 'app_store_not_found'
                    ? 404
                    : code === 'app_store_unavailable' || code === 'app_store_host_unavailable'
                      ? 503
                      : 409;
          return reply.code(status).send({ error: { code } });
        }
      }
    });
  };
  route('GET', '/items/:id/credential-options', async (authority, principal, request) => {
    const { id } = appStoreIdParamsSchema.parse(request.params);
    const { configurationKey, secretRef } = appStoreCredentialOptionsQuerySchema.parse(
      request.query
    );
    return appStoreCredentialOptionsSchema.parse(
      await authority.optionsFor(principal, id, configurationKey, secretRef)
    );
  });
  route('POST', '/items/:id/credential-references', async (authority, principal, request) => {
    const { id } = appStoreIdParamsSchema.parse(request.params);
    const input = appStoreCredentialIssueSchema.parse(request.body);
    return appStoreCredentialReferenceSchema.parse(
      await authority.issue(principal, id, input.externalAuthorizationId, input.configurationKey)
    );
  });
  route('POST', '/credential-references/:id/revoke', async (authority, principal, request) => {
    const { id } = appStoreIdParamsSchema.parse(request.params);
    appStoreEmptyInputSchema.parse(request.body);
    await authority.revoke(principal, id);
    return { revoked: true };
  });
}
