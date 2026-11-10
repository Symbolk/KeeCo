import type { FastifyInstance, RouteHandlerMethod } from 'fastify';

/** Compatibility tombstones for the retired per-client consent experiment.
 * Historical rows remain intact; they cannot create or override admin grants.
 */
export function registerEnterpriseAccess(app: FastifyInstance) {
  const retired: RouteHandlerMethod = async (_request, reply) =>
    reply
      .header('Cache-Control', 'no-store')
      .code(410)
      .send({
        error: {
          code: 'enterprise_access_retired',
          message: '企业资源权限由管理员分配。请在企业管理中管理成员权限。'
        }
      });
  app.get('/api/v1/settings/enterprise-access', retired);
  for (const action of ['save', 'verify', 'enable', 'disable'])
    app.post('/api/v1/settings/enterprise-access/' + action, retired);
  app.get('/api/v1/account/enterprise-access', retired);
  app.post('/api/v1/account/enterprise-access/consent', retired);
  app.post('/api/v1/account/enterprise-access/:id/revoke', retired);
}
