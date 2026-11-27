export type LinkeeCommunityAuthorization =
  | { state: 'unchecked' | 'unavailable' }
  | { state: 'verified'; canPublish: boolean; scopes: string[] };

export const linkeePublicationStatementVersion = 'v1';
export type LinkeeSubmissionStatus = {
  id: string;
  key: string;
  kind: 'agent' | 'plugin' | 'skill';
  version: string;
  reviewStatus: 'draft' | 'pending' | 'approved' | 'rejected' | 'unavailable';
  reviewNote: string;
  isListed: boolean;
  publishedVersion: string | null;
};

export type LinkeeCommunityStatus = {
  enabled: true;
  authorization: LinkeeCommunityAuthorization;
  settingsUrl: string;
  submissionsUrl?: string;
  authorizationRequest: { url: string; expiresAt: string } | null;
  authorizationNotice: 'expired' | 'denied' | null;
  reconnectRequired: boolean;
  account: { id: string; username: string } | null;
  team?: { id: string; name: string };
  expiresAt: string | null;
  credentialStorage: boolean;
  attribution: string;
};

export function linkeeCommunitySubmissionUrl(submissionsUrl: string, id?: string): string {
  if (!id) return submissionsUrl;
  const list = new URL(submissionsUrl);
  const detail = new URL('/admin/publish/resource', list);
  detail.search = new URLSearchParams({
    id,
    face: list.searchParams.get('face') ?? 'personal',
    returnTo: list.pathname + list.search
  }).toString();
  return detail.href;
}

export function canAccessCommunityMarkets(
  status: LinkeeCommunityStatus | { enabled: false } | undefined,
  now = Date.now()
): boolean {
  return !!(
    status?.enabled &&
    !status.reconnectRequired &&
    status.account &&
    status.expiresAt &&
    Date.parse(status.expiresAt) > now &&
    status.authorization?.state === 'verified'
  );
}
