import Fastify from 'fastify';
import { expect, it } from 'vitest';
import type { H2hService } from '@keeco/h2h';
import type { SessionService } from '@keeco/plugins/builtin/sessions';
import { registerPersonalCompanionRoutes } from '../apps/api/src/personal-companion.js';

it('skips an automatic greeting without a configured model instead of reporting a stale conversation', async () => {
  const app = Fastify();
  registerPersonalCompanionRoutes(
    app,
    null,
    'workspace',
    {
      submit: async () => ({
        ok: false,
        code: 'model_admission_refused',
        status: 422,
        message: 'model_unavailable'
      })
    } as unknown as SessionService,
    {
      sessions: {
        visit: async () => ({
          sessionId: 'companion',
          token: 'greeting-token',
          text: 'greeting',
          afterInputSeq: 0
        }),
        isSession: async () => false
      }
    } as unknown as H2hService,
    {
      actor: () => ({ tenantId: 'tenant', userId: 'owner' }),
      failed: async () => false
    }
  );
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/personal-companion/visit',
      payload: { timeZone: 'Asia/Shanghai' }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'skipped', reason: 'model_unavailable' });
  } finally {
    await app.close();
  }
});

it.each([
  {
    code: 'session_not_writable',
    expectedStatus: 200,
    result: { status: 'skipped', reason: 'conversation_changed' }
  },
  {
    code: 'permission_denied',
    expectedStatus: 409,
    result: { error: { code: 'companion_unavailable' } }
  }
])(
  'distinguishes stale automatic admission from authorization refusal: $code',
  async ({ code, expectedStatus, result }) => {
    const app = Fastify();
    registerPersonalCompanionRoutes(
      app,
      null,
      'workspace',
      {
        submit: async () => ({ ok: false, code, status: 409, message: code })
      } as unknown as SessionService,
      {
        sessions: {
          visit: async () => ({
            sessionId: 'companion',
            token: 'greeting-token',
            text: 'greeting',
            afterInputSeq: 0
          }),
          isSession: async () => false
        }
      } as unknown as H2hService,
      { actor: () => ({ tenantId: 'tenant', userId: 'owner' }), failed: async () => false }
    );
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/personal-companion/visit',
        payload: { timeZone: 'Asia/Shanghai' }
      });
      expect(response.statusCode).toBe(expectedStatus);
      expect(response.json()).toMatchObject(result);
    } finally {
      await app.close();
    }
  }
);

it('retains a real failed receipt even when the model is no longer ready', async () => {
  const app = Fastify();
  registerPersonalCompanionRoutes(
    app,
    null,
    'workspace',
    {
      submit: async () => ({ ok: true, inputId: 'accepted-greeting-input' })
    } as unknown as SessionService,
    {
      sessions: {
        visit: async () => ({
          sessionId: 'companion',
          token: 'greeting-token',
          text: 'greeting',
          afterInputSeq: 0
        }),
        isSession: async () => false
      }
    } as unknown as H2hService,
    {
      actor: () => ({ tenantId: 'tenant', userId: 'owner' }),
      canStartGreeting: async () => false,
      failed: async () => true
    }
  );
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/personal-companion/visit',
      payload: { timeZone: 'Asia/Shanghai' }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'failed', inputId: 'accepted-greeting-input' });
  } finally {
    await app.close();
  }
});
