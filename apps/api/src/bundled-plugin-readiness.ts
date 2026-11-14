import {
  CHANNEL_PROVIDERS,
  ChannelError,
  type ChannelCredentialsReader,
  type ChannelCredentialsView,
  type ChannelProvider
} from '@keeco/channels';

/** A loaded channel Fiber is not usable until its database credentials pass the adapter's local checks. */
function hasChannelCredentials(
  provider: Exclude<ChannelProvider, 'feishu'>,
  view: ChannelCredentialsView
): boolean {
  const present = (value: string) => value.trim().length > 0;
  switch (provider) {
    case 'wecom':
      return present(view.appId) && present(view.verificationToken) && present(view.encryptKey);
    case 'wechat':
      return present(view.appId);
    case 'telegram':
      return present(view.appId);
    case 'dingtalk':
      return present(view.appId) && present(view.appSecret) && present(view.botOpenId);
  }
}

/** Only the current tenant's unambiguous, locally configured channels may show as available. */
export async function unavailableBundledChannels(
  reader: ChannelCredentialsReader,
  tenantId: string
): Promise<ReadonlySet<string>> {
  const unavailable = new Set<string>();
  await Promise.all(
    CHANNEL_PROVIDERS.map(async (provider) => {
      // Feishu is a multi-feature Bundle; messaging credentials only govern messaging.
      if (provider === 'feishu') return;
      let view: ChannelCredentialsView | null;
      try {
        view = await reader.resolve(provider);
      } catch (error) {
        if (!(error instanceof ChannelError) || error.code !== 'channel_event_credentials')
          throw error;
        view = null;
      }
      if (!view || view.tenantId !== tenantId || !hasChannelCredentials(provider, view))
        unavailable.add(`${provider}-channel`);
    })
  );
  return unavailable;
}
