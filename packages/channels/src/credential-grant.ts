import {
  CredentialError,
  credentialKey,
  type CredentialKey,
  type CredentialStore,
  type OpenedCredential
} from '@keeco/credentials';
import { ChannelError, type ChannelProvider } from './types.js';
import { type ChannelCredentialsReader, type ChannelCredentialsView } from './credentials.js';

/**
 * Installation handle inside a channel plugin's credential key
 * (`feishu/default`). This is not the account id carried on a decoded
 * message: that id is the provider's external account, and for Telegram it
 * is the bot token.
 */
export const CHANNEL_CREDENTIAL_INSTALLATION = 'default';

export function channelCredentialKey(provider: ChannelProvider): CredentialKey {
  return credentialKey(provider, CHANNEL_CREDENTIAL_INSTALLATION);
}

export interface ChannelGrant {
  readonly appId: string;
  readonly appSecret: string;
  readonly verificationToken: string;
  readonly botOpenId: string;
  readonly encryptKey: string;
  readonly groupMentions: boolean;
  readonly timestampWindowSec: number;
  readonly agentId: number;
}

export function channelGrantFromView(view: ChannelCredentialsView): ChannelGrant {
  return {
    appId: view.appId,
    appSecret: view.appSecret,
    verificationToken: view.verificationToken,
    botOpenId: view.botOpenId,
    encryptKey: view.encryptKey,
    groupMentions: view.groupMentions,
    timestampWindowSec: view.timestampWindowSec,
    agentId: view.agentId
  };
}

/** Replace the channel plugin's grant. The seam does not interpret the fields. */
export async function writeChannelGrant(
  store: CredentialStore,
  tenantId: string,
  provider: ChannelProvider,
  grant: ChannelGrant
): Promise<void> {
  await store.modifyRecord(tenantId, channelCredentialKey(provider), () => ({
    appId: grant.appId,
    appSecret: grant.appSecret,
    verificationToken: grant.verificationToken,
    botOpenId: grant.botOpenId,
    encryptKey: grant.encryptKey,
    groupMentions: grant.groupMentions,
    timestampWindowSec: grant.timestampWindowSec,
    agentId: grant.agentId
  }));
}

/**
 * Channel adapters keep resolving one provider view per operation. A stored
 * grant wins. A historical `channel_credentials` row is used only when this
 * installation has no grant, so existing ingress keeps working.
 */
export class GrantChannelCredentialsReader implements ChannelCredentialsReader {
  constructor(
    private readonly store: Pick<CredentialStore, 'readSole'>,
    private readonly legacy: ChannelCredentialsReader | null = null
  ) {}

  async resolve(provider: ChannelProvider): Promise<ChannelCredentialsView | null> {
    let opened: OpenedCredential | undefined;
    try {
      opened = await this.store.readSole(channelCredentialKey(provider));
    } catch (error) {
      if (error instanceof CredentialError && error.code === 'credential_ambiguous') {
        throw new ChannelError(
          'channel_event_credentials',
          'Channel credentials are ambiguous for this provider.'
        );
      }
      if (error instanceof CredentialError && error.code === 'credential_unreadable') {
        throw new ChannelError(
          'channel_event_credentials',
          'Channel credential record could not be opened.'
        );
      }
      throw error;
    }
    if (opened === undefined) return (await this.legacy?.resolve(provider)) ?? null;
    const grant = channelGrantFromPayload(opened.payload);
    if (grant === null) {
      throw new ChannelError(
        'channel_event_credentials',
        'Channel credential record is malformed.'
      );
    }
    return { tenantId: opened.tenantId, provider, ...grant };
  }
}

export function channelGrantFromPayload(payload: unknown): ChannelGrant | null {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  const appId = text(record['appId']);
  const appSecret = text(record['appSecret']);
  const verificationToken = text(record['verificationToken']);
  const botOpenId = text(record['botOpenId']);
  const encryptKey = text(record['encryptKey']);
  const groupMentions = flag(record['groupMentions']);
  const timestampWindowSec = whole(record['timestampWindowSec']);
  const agentId = whole(record['agentId']);
  if (
    appId === null ||
    appSecret === null ||
    verificationToken === null ||
    botOpenId === null ||
    encryptKey === null ||
    groupMentions === null ||
    timestampWindowSec === null ||
    agentId === null
  ) {
    return null;
  }
  return {
    appId,
    appSecret,
    verificationToken,
    botOpenId,
    encryptKey,
    groupMentions,
    timestampWindowSec,
    agentId
  };
}

function text(value: unknown): string | null {
  if (value === undefined) return '';
  return typeof value === 'string' ? value : null;
}

function flag(value: unknown): boolean | null {
  if (value === undefined) return false;
  return typeof value === 'boolean' ? value : null;
}

function whole(value: unknown): number | null {
  if (value === undefined) return 0;
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}
