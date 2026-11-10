import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { unavailableHostFeatures } from '../apps/api/src/host-feature-availability.js';

it('reports only mounted host facilities, without inferring them from the database or account', async () => {
  const app = Fastify();
  try {
    app.get('/api/v1/external-agents', async () => ({ agents: [] }));
    app.get('/api/v1/whiteboards/capabilities', async () => ({ available: false }));
    await app.ready();
    expect(unavailableHostFeatures(app)).toEqual([
      'lanSessions',
      'localPerformance',
      'personalContacts'
    ]);
  } finally {
    await app.close();
  }
});
