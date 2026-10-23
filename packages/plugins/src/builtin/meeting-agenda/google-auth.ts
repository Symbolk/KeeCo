import { createCalendarAuth, type CalendarAuthOptions } from './calendar-auth.js';
import {
  createGoogleCalendarApi,
  googleAppInput,
  googleCredential,
  GOOGLE_CALENDAR_SCOPES,
  type GoogleCalendarApi
} from './google-api.js';
export const GOOGLE_CALLBACK_PATH = '/integrations/meeting-agenda/google/callback';
export interface GoogleAuthOptions extends Omit<CalendarAuthOptions, 'productApp'> {
  /** Public native app ID supplied by the trusted product host, never by a user form. */
  productClientId?: string;
  api?: GoogleCalendarApi;
}
export function createGoogleAuth(options: GoogleAuthOptions) {
  const api = options.api ?? createGoogleCalendarApi();
  return createCalendarAuth(
    {
      ...options,
      ...(options.productClientId !== undefined
        ? { productApp: { clientId: options.productClientId, clientType: 'desktop' } }
        : {})
    },
    {
      id: 'google',
      label: 'Google',
      appSchema: googleAppInput,
      credentialSchema: googleCredential,
      authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      authorizationParameters: { access_type: 'offline' },
      scopes: GOOGLE_CALENDAR_SCOPES,
      now: api.now,
      token: (app, grant) => api.token(googleAppInput.parse(app), grant)
    }
  );
}
export type GoogleAuth = ReturnType<typeof createGoogleAuth>;
