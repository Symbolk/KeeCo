import Fastify from 'fastify';
import { Context } from '@keeco/cordis';
import { afterEach, expect, it } from 'vitest';
import {
  channelRegistryPlugin,
  createChannelAdapterPlugin,
  createChannelsPlugin,
  ChannelHostTokenSigner,
  type InboundServiceOptions
} from '@keeco/channels';
import { registerChannelRoutes } from '../apps/api/src/channels.js';
import { registerChannelHostRoutes } from '../apps/api/src/channel-host.js';

const roots: Context[] = [];
afterEach(async () => {
  for (const ctx of roots.splice(0)) await ctx.fiber.dispose();
});

it('uses the current Cordis channel instance across HTTP unplug and restoration', async () => {
  const ctx = new Context();
  roots.push(ctx);
  await ctx.plugin(channelRegistryPlugin);
  await ctx.plugin(
    createChannelAdapterPlugin({
      provider: 'feishu',
      decoder: {
        async decode() {
          return {
            message: {
              provider: 'feishu',
              accountId: 'account',
              providerTenantId: 'provider-tenant',
              providerEventId: 'event',
              providerConversation: 'conversation',
              providerUserId: 'user',
              text: 'hello'
            }
          };
        }
      }
    })
  );
  const inbound: InboundServiceOptions = {
    identities: { resolveActor: async () => ({ tenantId: 'tenant', userId: 'owner' }) },
    conversations: {
      startConversation: async () => ({
        sessionId: 'session',
        conversationId: 'run',
        created: true
      })
    },
    launcher: null,
    completion: null,
    routes: null,
    outbound: null,
    statusNotice: false,
    admissionLimiter: null
  };
  const plugin = () => createChannelsPlugin({ inbound, dispatcher: null, reconciler: null });
  const firstFiber = ctx.plugin(plugin());
  await firstFiber;
  const first = ctx.channels;
  const app = Fastify();
  registerChannelRoutes(app, {
    registry: ctx.channelRegistry.registry,
    resolveRegistry: () => ctx.channelRegistry?.registry ?? null,
    inbound: first.inbound,
    resolveInbound: () => ctx.channels?.inbound ?? null,
    botLink: null,
    requireAdmin: async () => false
  });
  const tokens = new ChannelHostTokenSigner(
    Buffer.from('debug-host-key-0123456789', 'utf8'),
    60_000
  );
  registerChannelHostRoutes(app, {
    tokens,
    inbound: first.inbound,
    resolveInbound: () => ctx.channels?.inbound ?? null,
    binder: null,
    limiter: null
  });
  const post = () =>
    app.inject({
      method: 'POST',
      url: '/integrations/feishu/events',
      headers: { 'content-type': 'application/json' },
      payload: '{}'
    });
  const hostPost = () =>
    app.inject({
      method: 'POST',
      url: '/host/v1/channels/installation/inbound',
      headers: {
        authorization: `Bearer ${
          tokens.issue({
            installationId: 'installation',
            provider: 'feishu',
            accountId: 'account',
            tenantId: 'tenant'
          }).token
        }`,
        'idempotency-key': 'event',
        'content-type': 'application/json'
      },
      payload: JSON.stringify({
        message: {
          accountId: 'account',
          providerTenantId: 'provider-tenant',
          providerEventId: 'event',
          providerConversation: 'conversation',
          providerUserId: 'user',
          text: 'hello'
        }
      })
    });
  try {
    expect((await post()).json()).toMatchObject({ status: 'admitted' });
    expect((await hostPost()).json()).toEqual({ status: 'accepted' });
    await firstFiber.dispose();
    expect(first.released).toBe(true);
    const unavailable = await post();
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json()).toMatchObject({
      error: { code: 'channel_admission_unavailable' }
    });
    expect((await hostPost()).json()).toEqual({ code: 'unavailable' });
    await ctx.plugin(plugin());
    expect(ctx.channels).not.toBe(first);
    expect((await post()).json()).toMatchObject({ status: 'admitted' });
    expect((await hostPost()).json()).toEqual({ status: 'accepted' });
  } finally {
    await app.close();
  }
});
