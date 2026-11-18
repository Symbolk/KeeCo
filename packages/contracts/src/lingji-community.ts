export type LingjiCommunityAuthorization =
  | { state: 'unchecked' | 'unavailable' }
  | { state: 'verified'; canPublish: boolean; scopes: string[] };

export type LingjiCommunityStatus = {
  enabled: true;
  authorization: LingjiCommunityAuthorization;
  settingsUrl: string;
  authorizationRequest: { url: string; expiresAt: string } | null;
  authorizationNotice: 'expired' | 'denied' | null;
  reconnectRequired: boolean;
  account: { id: string; username: string } | null;
  expiresAt: string | null;
  credentialStorage: boolean;
  attribution: string;
};
