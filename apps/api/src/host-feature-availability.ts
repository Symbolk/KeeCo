import type { FastifyInstance } from 'fastify';

/** Mounted host facilities, independent of a user's resource permissions. */
export function unavailableHostFeatures(app: FastifyInstance): string[] {
  return [
    { feature: 'externalAgents', method: 'GET' as const, url: '/api/v1/external-agents' },
    {
      feature: 'lanSessions',
      method: 'POST' as const,
      url: '/api/v1/connectors/devices/lan/sessions-list'
    },
    {
      feature: 'localPerformance',
      method: 'GET' as const,
      url: '/api/v1/system/local-performance'
    },
    { feature: 'personalContacts', method: 'GET' as const, url: '/api/v1/personal-contacts' },
    { feature: 'whiteboards', method: 'GET' as const, url: '/api/v1/whiteboards/capabilities' }
  ]
    .filter(({ method, url }) => !app.hasRoute({ method, url }))
    .map(({ feature }) => feature);
}
