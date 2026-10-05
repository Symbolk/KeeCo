import Fastify from 'fastify';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import {
  registerPluginMarketOffers,
  savedCompositionPreview
} from '../apps/api/src/plugin-market-offers.js';

describe('saved plugin composition preview', () => {
  it('returns a stable selection digest without inventing an execution plan', () => {
    const document = {
      ref: { selectionId: 'selection-1', revisionId: 'revision-1', digest: 'selection-digest' },
      policy: { policyId: 'policy-1', revisionId: 'revision-1', digest: 'policy-digest' },
      slots: [{ slotId: 'tools', selections: [{ offer: { offerId: 'tool-1' } }] }]
    };
    const sourceSnapshot = { revisionId: 'source-1', digest: 'source-digest' };
    const first = savedCompositionPreview(document, sourceSnapshot);
    expect(savedCompositionPreview(document, sourceSnapshot)).toEqual(first);
    expect(first.runtime).toEqual({
      state: 'not_prepared',
      publicationId: null,
      reason: 'No verified executable composition has been prepared for this selection.'
    });
    expect(first).not.toHaveProperty('executionPlanId');
    expect(first).not.toHaveProperty('structuralRevisionId');
    expect(
      savedCompositionPreview({ ...document, slots: [] }, sourceSnapshot).compositionDigest
    ).not.toBe(first.compositionDigest);
  });

  it('serves the saved state and rejects a missing selection reference', async () => {
    const document = {
      ref: { selectionId: 'selection-1', revisionId: 'revision-1', digest: 'selection-digest' },
      policy: { policyId: 'policy-1', revisionId: 'revision-1', digest: 'policy-digest' },
      slots: []
    };
    const snapshot = { revisionId: 'source-1', digest: 'source-digest' };
    const pool = {
      query: async () => ({ rows: [{ document, source_snapshot: snapshot }] })
    } as unknown as Pool;
    const app = Fastify();
    registerPluginMarketOffers(app, {
      pool,
      authorize: async () => true,
      resolveActor: () => ({ tenantId: 'tenant-1', userId: 'operator' })
    });
    try {
      await app.ready();
      const payload = {
        subject: { kind: 'agent', id: 'agent-1' },
        selection: document.ref
      };
      const first = await app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/compositions/preview',
        payload
      });
      expect(first.statusCode).toBe(200);
      expect(first.json()).toEqual(savedCompositionPreview(document, snapshot));
      const second = await app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/compositions/preview',
        payload
      });
      expect(second.json()).toEqual(first.json());
      const invalid = await app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/compositions/preview',
        payload: { subject: payload.subject }
      });
      expect(invalid.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
