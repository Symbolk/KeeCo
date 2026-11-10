import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { ApplicationInvocation } from '@keeco/contracts';
import { z } from 'zod';
import { isEntityId } from '@keeco/ids';
import {
  PersonalContacts,
  ContactError,
  personalContactListSchema,
  personalContactCreateSchema,
  personalContactUpdateSchema,
  personalContactRemoveSchema
} from '@keeco/plugins/builtin/directory';

export function registerPersonalContactRoutes(
  app: FastifyInstance,
  options: {
    service: PersonalContacts;
    resolve(
      request: FastifyRequest
    ): Promise<{ ownerId: string; invocation: ApplicationInvocation } | null>;
  }
) {
  type Access = ReturnType<PersonalContacts['forInvocation']>;
  const handle =
    (action: (access: Access, ownerId: string, request: FastifyRequest) => Promise<unknown>) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      try {
        const access = await options.resolve(request);
        if (!access)
          return reply
            .code(401)
            .send({ error: { code: 'authentication_required', message: '身份暂不可用。' } });
        return await action(
          options.service.forInvocation(access.invocation),
          access.ownerId,
          request
        );
      } catch (error) {
        if (error instanceof z.ZodError)
          return reply
            .code(400)
            .send({ error: { code: 'contact_invalid', message: '请输入有效的联系人信息。' } });
        if (error instanceof ContactError)
          return reply
            .code(error.statusCode)
            .send({ error: { code: 'contact_conflict', message: error.message } });
        if (error instanceof Error && 'statusCode' in error && 'applicationPublicMessage' in error)
          return reply.code(Number(error.statusCode)).send({
            error: { code: 'directory_access_denied', message: error.applicationPublicMessage }
          });
        throw error;
      }
    };
  const idOf = (request: FastifyRequest) =>
    z.strictObject({ id: z.string().refine(isEntityId) }).parse(request.params).id;
  app.get(
    '/api/v1/personal-contacts',
    handle((service, ownerId, request) =>
      service.list(ownerId, personalContactListSchema.parse(request.query))
    )
  );
  app.post(
    '/api/v1/personal-contacts',
    handle(async (service, ownerId, request) => ({
      contact: await service.create(ownerId, personalContactCreateSchema.parse(request.body))
    }))
  );
  app.post(
    '/api/v1/personal-contacts/:id',
    handle(async (service, ownerId, request) => ({
      contact: await service.update(
        ownerId,
        idOf(request),
        personalContactUpdateSchema.parse(request.body)
      )
    }))
  );
  app.post(
    '/api/v1/personal-contacts/:id/remove',
    handle((service, ownerId, request) =>
      service.remove(ownerId, idOf(request), personalContactRemoveSchema.parse(request.body))
    )
  );
}
