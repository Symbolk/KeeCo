import type { FastifyRequest } from 'fastify';
export interface ManagementAuthorization {
  resolveActor(request: FastifyRequest): { tenantId: string; userId: string } | null;
  authorize(actor: { tenantId: string; userId: string }, permission: string): Promise<boolean>;
  authorizePlatform?(
    actor: { tenantId: string; userId: string },
    permission: string
  ): Promise<boolean>;
}
