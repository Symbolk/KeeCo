import type {
  HostOAuthProvider,
  HostOAuthSettings,
  UpdateHostOAuthRequest
} from '@tlaic/shared/api';
import { isHostOAuthCallbackUrl } from './hostOAuth';

export interface HostOAuthFormValues {
  enabled: boolean;
  messagingEnabled?: boolean;
  webhookFallbackEnabled?: boolean;
  clientId: string;
  clientSecret?: string;
  eventVerificationToken?: string;
  eventEncryptKey?: string;
  redirectUri?: string;
  authUrl?: string;
  tokenUrl?: string;
  userInfoUrl?: string;
}

export interface FeishuSetupReadiness {
  credentialsReady: boolean;
  loginReady: boolean;
  messagingReady: boolean;
  webhookReady: boolean;
}

export function hostOAuthSettingsToForm(settings: HostOAuthSettings): HostOAuthFormValues {
  return {
    enabled: settings.enabled,
    messagingEnabled: settings.messagingEnabled ?? false,
    webhookFallbackEnabled: Boolean(
      settings.hasEventVerificationToken || settings.hasEventEncryptKey
    ),
    clientId: settings.clientId ?? '',
    clientSecret: undefined,
    eventVerificationToken: undefined,
    eventEncryptKey: undefined,
    redirectUri: settings.redirectUri ?? '',
    authUrl: settings.authUrl ?? '',
    tokenUrl: settings.tokenUrl ?? '',
    userInfoUrl: settings.userInfoUrl ?? ''
  };
}

export function buildHostOAuthUpdateRequest(
  provider: HostOAuthProvider,
  values: HostOAuthFormValues,
  settings: HostOAuthSettings
): UpdateHostOAuthRequest {
  const body: UpdateHostOAuthRequest = {
    enabled: values.enabled,
    clientId: values.clientId.trim(),
    redirectUri: values.redirectUri?.trim() ?? ''
  };
  const secret = trimOptional(values.clientSecret);
  if (secret) body.clientSecret = secret;

  if (provider === 'feishu') {
    body.messagingEnabled = Boolean(values.messagingEnabled);
    if (values.webhookFallbackEnabled) {
      const verificationToken = trimOptional(values.eventVerificationToken);
      const encryptKey = trimOptional(values.eventEncryptKey);
      if (verificationToken) body.eventVerificationToken = verificationToken;
      if (encryptKey) body.eventEncryptKey = encryptKey;
    } else {
      if (settings.hasEventVerificationToken) body.eventVerificationToken = '';
      if (settings.hasEventEncryptKey) body.eventEncryptKey = '';
    }
  }

  if (provider === 'wecom') {
    body.authUrl = values.authUrl?.trim() || undefined;
    body.tokenUrl = values.tokenUrl?.trim() || undefined;
    body.userInfoUrl = values.userInfoUrl?.trim() || undefined;
  }
  return body;
}

export function getFeishuSetupReadiness(
  values: HostOAuthFormValues,
  settings: HostOAuthSettings
): FeishuSetupReadiness {
  const clientIdReady = Boolean(values.clientId.trim());
  const clientSecretReady = Boolean(trimOptional(values.clientSecret) || settings.hasClientSecret);
  const credentialsReady = clientIdReady && clientSecretReady;
  const loginReady =
    !values.enabled ||
    (credentialsReady && isHostOAuthCallbackUrl('feishu', values.redirectUri ?? ''));
  const webhookReady =
    !values.webhookFallbackEnabled ||
    Boolean(trimOptional(values.eventVerificationToken) || settings.hasEventVerificationToken);
  const messagingReady = !values.messagingEnabled || (credentialsReady && webhookReady);
  return { credentialsReady, loginReady, messagingReady, webhookReady };
}

export function trimOptional(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
