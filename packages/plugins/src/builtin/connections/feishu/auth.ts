import { createFeishuWebAuthorization } from './web-auth.js';
import { createCalendarAuth, type CalendarAuthOptions } from './oauth.js';
import {
  createFeishuApi,
  feishuAppInput,
  feishuCredential,
  FEISHU_CALENDAR_SCOPES,
  type FeishuApi
} from './api.js';
export const FEISHU_CALLBACK_PATH = '/integrations/meeting-agenda/feishu/callback';
export interface FeishuAuthOptions extends CalendarAuthOptions {
  api?: FeishuApi;
}
export function createFeishuAuth(options: FeishuAuthOptions) {
  const api = options.api ?? createFeishuApi();
  return createCalendarAuth(options, {
    id: 'feishu',
    web: createFeishuWebAuthorization(api),
    label: '飞书',
    appSchema: feishuAppInput,
    credentialSchema: feishuCredential,
    authorizationEndpoint: 'https://accounts.feishu.cn/open-apis/authen/v1/authorize',
    scopes: FEISHU_CALENDAR_SCOPES,
    now: api.now,
    token: (app, grant) => api.token(feishuAppInput.parse(app), grant)
  });
}
export type FeishuAuth = ReturnType<typeof createFeishuAuth>;
