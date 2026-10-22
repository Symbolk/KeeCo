import { createCalendarAuth, type CalendarAuthOptions } from './calendar-auth.js';
import {
  createDingTalkCalendarApi,
  dingtalkAppInput,
  dingtalkCredential,
  DINGTALK_CALENDAR_SCOPES,
  type DingTalkCalendarApi
} from './dingtalk-api.js';
export const DINGTALK_CALLBACK_PATH = '/integrations/meeting-agenda/dingtalk/callback';
export interface DingTalkAuthOptions extends CalendarAuthOptions {
  api?: DingTalkCalendarApi;
}
export function createDingTalkAuth(options: DingTalkAuthOptions) {
  const api = options.api ?? createDingTalkCalendarApi();
  return createCalendarAuth(options, {
    id: 'dingtalk',
    label: '钉钉',
    appSchema: dingtalkAppInput,
    credentialSchema: dingtalkCredential,
    authorizationEndpoint: 'https://login.dingtalk.com/oauth2/auth',
    // Official delegated web flow uses clientSecret and authCode; its token contract
    // does not provide PKCE fields. Other providers keep their required S256 flow.
    pkce: false,
    codeParameter: 'authCode',
    scopes: DINGTALK_CALENDAR_SCOPES,
    now: api.now,
    token: (app, grant) => api.token(dingtalkAppInput.parse(app), grant)
  });
}
export type DingTalkAuth = ReturnType<typeof createDingTalkAuth>;
