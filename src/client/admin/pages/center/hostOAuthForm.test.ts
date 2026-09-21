import { describe, expect, it } from 'vitest';
import type { HostOAuthSettings } from '@tlaic/shared/api';
import {
  buildHostOAuthUpdateRequest,
  getFeishuSetupReadiness,
  hostOAuthSettingsToForm
} from './hostOAuthForm';

const emptyFeishuSettings: HostOAuthSettings = {
  provider: 'feishu',
  enabled: false,
  hasClientSecret: false,
  hasEventVerificationToken: false,
  hasEventEncryptKey: false,
  messagingEnabled: false,
  messagingReady: false
};

describe('buildHostOAuthUpdateRequest', () => {
  it('supports the recommended long-connection setup without webhook secrets', () => {
    const body = buildHostOAuthUpdateRequest(
      'feishu',
      {
        enabled: false,
        messagingEnabled: true,
        webhookFallbackEnabled: false,
        clientId: ' cli-app ',
        clientSecret: ' app-secret ',
        redirectUri: ''
      },
      emptyFeishuSettings
    );

    expect(body).toEqual({
      enabled: false,
      messagingEnabled: true,
      clientId: 'cli-app',
      clientSecret: 'app-secret',
      redirectUri: ''
    });
  });

  it('submits a messaging-only setup when the hidden redirect field is unmounted', () => {
    const body = buildHostOAuthUpdateRequest(
      'feishu',
      {
        enabled: false,
        messagingEnabled: true,
        webhookFallbackEnabled: false,
        clientId: 'cli-app',
        clientSecret: 'app-secret'
      },
      emptyFeishuSettings
    );

    expect(body).toEqual({
      enabled: false,
      messagingEnabled: true,
      clientId: 'cli-app',
      clientSecret: 'app-secret',
      redirectUri: ''
    });
  });

  it('includes webhook secrets only when webhook fallback is enabled', () => {
    const body = buildHostOAuthUpdateRequest(
      'feishu',
      {
        enabled: false,
        messagingEnabled: true,
        webhookFallbackEnabled: true,
        clientId: 'cli-app',
        eventVerificationToken: ' verify-token ',
        eventEncryptKey: ' encrypt-key ',
        redirectUri: ''
      },
      emptyFeishuSettings
    );

    expect(body.eventVerificationToken).toBe('verify-token');
    expect(body.eventEncryptKey).toBe('encrypt-key');
  });

  it('clears stored webhook secrets when fallback is explicitly disabled', () => {
    const body = buildHostOAuthUpdateRequest(
      'feishu',
      {
        enabled: false,
        messagingEnabled: true,
        webhookFallbackEnabled: false,
        clientId: 'cli-app',
        redirectUri: ''
      },
      {
        ...emptyFeishuSettings,
        hasClientSecret: true,
        hasEventVerificationToken: true,
        hasEventEncryptKey: true
      }
    );

    expect(body.eventVerificationToken).toBe('');
    expect(body.eventEncryptKey).toBe('');
  });
});

describe('Feishu setup state', () => {
  it('treats App ID and App Secret as sufficient for long-connection messaging', () => {
    const readiness = getFeishuSetupReadiness(
      {
        enabled: false,
        messagingEnabled: true,
        webhookFallbackEnabled: false,
        clientId: 'cli-app',
        clientSecret: 'app-secret',
        redirectUri: ''
      },
      emptyFeishuSettings
    );

    expect(readiness.credentialsReady).toBe(true);
    expect(readiness.messagingReady).toBe(true);
    expect(readiness.webhookReady).toBe(true);
  });

  it('requires a Verification Token only for webhook fallback', () => {
    const readiness = getFeishuSetupReadiness(
      {
        enabled: false,
        messagingEnabled: true,
        webhookFallbackEnabled: true,
        clientId: 'cli-app',
        clientSecret: 'app-secret',
        redirectUri: ''
      },
      emptyFeishuSettings
    );

    expect(readiness.credentialsReady).toBe(true);
    expect(readiness.webhookReady).toBe(false);
    expect(readiness.messagingReady).toBe(false);
  });

  it('restores webhook fallback only when webhook credentials already exist', () => {
    expect(
      hostOAuthSettingsToForm({
        ...emptyFeishuSettings,
        hasEventVerificationToken: true
      }).webhookFallbackEnabled
    ).toBe(true);
    expect(hostOAuthSettingsToForm(emptyFeishuSettings).webhookFallbackEnabled).toBe(false);
  });
});
