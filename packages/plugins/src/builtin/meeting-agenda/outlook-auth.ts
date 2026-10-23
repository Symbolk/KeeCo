import { createCalendarAuth, type CalendarAuthOptions } from './calendar-auth.js';
import {
  createOutlookCalendarApi,
  outlookAppInput,
  outlookCredential,
  OUTLOOK_CALENDAR_SCOPES,
  type OutlookCalendarApi
} from './outlook-api.js';
export const OUTLOOK_CALLBACK_PATH = '/integrations/meeting-agenda/outlook/callback';
export interface OutlookAuthOptions extends Omit<CalendarAuthOptions, 'productApp'> {
  /** Public native app ID supplied by the trusted product host, never by a user form. */
  productClientId?: string;
  api?: OutlookCalendarApi;
}
export function createOutlookAuth(options: OutlookAuthOptions) {
  if (new URL(options.localOrigin).hostname === '[::1]')
    throw new Error('Outlook 回调需要 IPv4 本机地址');
  const api = options.api ?? createOutlookCalendarApi();
  return createCalendarAuth(
    {
      ...options,
      ...(options.productClientId !== undefined
        ? {
            localOrigin: options.localOrigin.replace('127.0.0.1', 'localhost'),
            productApp: { clientId: options.productClientId, clientType: 'desktop' }
          }
        : {})
    },
    {
      id: 'outlook',
      label: 'Outlook',
      appSchema: outlookAppInput,
      credentialSchema: outlookCredential,
      authorizationEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      scopes: OUTLOOK_CALENDAR_SCOPES,
      now: api.now,
      token: (app, grant) => api.token(outlookAppInput.parse(app), grant)
    }
  );
}
export type OutlookAuth = ReturnType<typeof createOutlookAuth>;
