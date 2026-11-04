import { afterEach, expect, it, vi } from 'vitest';
import {
  ConfirmedDeliveryRejection,
  type ChannelCredentialsView,
  type OutboundDelivery
} from '@keeco/channels';
import {
  createFeishuChannelAdapter,
  createInstalledFeishuChannelAdapter
} from '../apps/api/src/channels-feishu.js';

const delivery: OutboundDelivery = {
  tenantId: 'tenant-a',
  provider: 'feishu',
  accountId: 'cli_a',
  providerConversation: 'chat:room',
  text: 'hello'
};
const grant: ChannelCredentialsView = {
  tenantId: 'tenant-a',
  provider: 'feishu',
  appId: 'cli_a',
  appSecret: 'secret-a',
  verificationToken: 'verify',
  botOpenId: 'bot',
  encryptKey: 'key',
  groupMentions: true,
  timestampWindowSec: 300,
  agentId: 0
};
afterEach(() => vi.unstubAllGlobals());
function fixture() {
  let view: ChannelCredentialsView | null = { ...grant };
  const calls: string[] = [];
  let afterToken = () => {};
  let afterSend = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('tenant_access_token')) {
        afterToken();
        return Response.json({ code: 0, tenant_access_token: 'token' });
      }
      afterSend();
      return Response.json({ code: 0, data: { message_id: 'message' } });
    })
  );
  const credentials = { resolve: async () => view };
  return {
    credentials,
    calls,
    adapter: createFeishuChannelAdapter({ credentials }),
    setView(value: ChannelCredentialsView | null) {
      view = value;
    },
    onToken(fn: () => void) {
      afterToken = fn;
    },
    onSend(fn: () => void) {
      afterSend = fn;
    }
  };
}

it.each([{ tenantId: 'tenant-b' }, { accountId: 'cli_b' }, { provider: 'wecom' as const }])(
  'rejects mismatched delivery binding before requesting a token: %j',
  async (mismatch) => {
    const f = fixture();
    await expect(f.adapter.sender!.send({ ...delivery, ...mismatch })).rejects.toMatchObject({
      code: 'channel_event_credentials'
    });
    expect(f.calls).toEqual([]);
  }
);

it('rejects a cross-tenant card update before any network request', async () => {
  const f = fixture();
  await expect(
    f.adapter.sender!.update!({
      ...delivery,
      tenantId: 'tenant-b',
      messageId: 'message',
      content: { type: 'markdown', text: 'changed' }
    })
  ).rejects.toMatchObject({ code: 'channel_event_credentials' });
  expect(f.calls).toEqual([]);
});

it('does not use a token after its credential was revoked during token acquisition', async () => {
  const f = fixture();
  f.onToken(() => f.setView(null));
  await expect(f.adapter.sender!.send(delivery)).rejects.toThrow();
  expect(f.calls).toHaveLength(1);
  expect(f.calls[0]).toContain('tenant_access_token');
});

it('does not use a token after the application secret changes', async () => {
  const f = fixture();
  f.onToken(() => f.setView({ ...grant, appSecret: 'rotated' }));
  await expect(f.adapter.sender!.send(delivery)).rejects.toThrow();
  expect(f.calls).toHaveLength(1);
});

it('stops later chunks after revocation and keeps the already-sent outcome uncertain', async () => {
  const f = fixture();
  f.onSend(() => f.setView(null));
  const outcome = await f.adapter.sender!.send({ ...delivery, text: 'x'.repeat(24001) }).then(
    () => null,
    (error) => error
  );
  expect(outcome).toBeInstanceOf(Error);
  expect(outcome).not.toBeInstanceOf(ConfirmedDeliveryRejection);
  expect(f.calls).toHaveLength(2);
});

it('requires an installed delivery authority and routes token and message requests only through it', async () => {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('ambient fetch must not be used');
    })
  );
  expect(() =>
    createInstalledFeishuChannelAdapter({ credentials: { resolve: async () => grant } } as never)
  ).toThrow('feishu_delivery_authority_required');
  const adapter = createInstalledFeishuChannelAdapter({
    credentials: { resolve: async () => grant },
    withDelivery: async (selected, work) => {
      expect(selected).toEqual(delivery);
      return work(async (url, _init, phase) => {
        calls.push(phase ?? 'send');
        return url.includes('tenant_access_token')
          ? { code: 0, tenant_access_token: 'bound-token' }
          : { code: 0, data: { message_id: 'bound-message' } };
      });
    }
  });
  expect(await adapter.sender!.send(delivery)).toEqual({ messageIds: ['bound-message'] });
  expect(calls).toEqual(['token', 'send']);
  expect(fetch).not.toHaveBeenCalled();
});

it('captures the delivery before credential lookup yields so later input mutation cannot change the authorized destination', async () => {
  const selected = { ...delivery };
  const seen: OutboundDelivery[] = [];
  const bodies: Record<string, unknown>[] = [];
  const adapter = createInstalledFeishuChannelAdapter({
    credentials: {
      resolve: async () => {
        selected.providerConversation = 'chat:other';
        selected.text = 'changed';
        return grant;
      }
    },
    withDelivery: async (value, work) => {
      seen.push(value);
      return work(async (url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return url.includes('tenant_access_token')
          ? { code: 0, tenant_access_token: 'token' }
          : { code: 0, data: { message_id: 'message' } };
      });
    }
  });
  await adapter.sender!.send(selected);
  expect(seen[0]).toMatchObject(delivery);
  expect(bodies.at(-1)).toMatchObject({
    receive_id: 'room',
    content: JSON.stringify({ text: 'hello' })
  });
});

it('requires explicit trusted routing for an existing platform credential instead of treating its empty tenant as a wildcard', async () => {
  const f = fixture();
  const platform = { ...grant, tenantId: '' };
  f.setView(platform);
  await expect(f.adapter.sender!.send(delivery)).rejects.toMatchObject({
    code: 'channel_event_credentials'
  });
  expect(f.calls).toEqual([]);
  const request = async (url: string) =>
    url.includes('tenant_access_token')
      ? { code: 0, tenant_access_token: 'token' }
      : { code: 0, data: { message_id: 'platform-message' } };
  const adapter = createInstalledFeishuChannelAdapter({
    credentials: f.credentials,
    withDelivery: async (selected, work) =>
      work(request, {
        credentialTenantId: '',
        deliveryTenantId: selected.tenantId,
        provider: 'feishu',
        appId: selected.accountId
      })
  });
  expect(await adapter.sender!.send(delivery)).toEqual({ messageIds: ['platform-message'] });
});

it('does not let a platform routing proof substitute a different tenant or application', async () => {
  const f = fixture();
  f.setView({ ...grant, tenantId: '' });
  const adapter = createInstalledFeishuChannelAdapter({
    credentials: f.credentials,
    withDelivery: async (_selected, work) =>
      work(
        async () => {
          throw new Error('must not send');
        },
        {
          credentialTenantId: '',
          deliveryTenantId: 'different',
          provider: 'feishu',
          appId: grant.appId
        }
      )
  });
  await expect(adapter.sender!.send(delivery)).rejects.toMatchObject({
    code: 'channel_event_credentials'
  });
  expect(f.calls).toEqual([]);
});

it('never treats an empty delivery tenant as an authenticated platform actor', async () => {
  const f = fixture();
  f.setView({ ...grant, tenantId: '' });
  await expect(f.adapter.sender!.send({ ...delivery, tenantId: '' })).rejects.toMatchObject({
    code: 'channel_event_credentials'
  });
  expect(f.calls).toEqual([]);
});
