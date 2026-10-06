import {
  ChannelError,
  type ChannelAdapter,
  type ChannelCredentialsReader,
  type OutboundDelivery
} from '@keeco/channels';

/**
 * DingTalk channel adapter (P19 batch 37) — a fidelity port of the legacy Go
 * `plugins/builtin/channel/dingtalk/main.go` handleSend. The legacy plugin
 * is SEND-ONLY (it exposes no decode/verify operations — DingTalk robot
 * ingress traveled other surfaces in the old deployment), so this adapter
 * contributes exactly one surface: the OutboundSender.
 *
 * Legacy send contract:
 *
 *  - token: POST {apiBase}/v1.0/oauth2/accessToken with
 *    {appKey: AppID, appSecret: AppSecret}; missing accessToken →
 *    delivery_failed;
 *  - message: msgParam = JSON {content: text}, body {robotCode,
 *    msgKey: "sampleText", msgParam}; "staff:<id>" conversations go to
 *    /v1.0/robot/oToMessages/batchSend with userIds, "cid:<id>" conversations
 *    go to /v1.0/robot/groupMessages/send with openConversationId;
 *  - the token rides the x-acs-dingtalk-access-token header; a non-zero
 *    response code → delivery_failed;
 *  - empty text or conversation → invalid_request (never delivered).
 *
 * Credentials come from the database plane: app_id = AppID (appKey),
 * app_secret = AppSecret, bot_open_id = RobotCode. The sender resolves the
 * single unambiguous row (zero rows / ambiguous rows fail closed through
 * channel_event_credentials, matching every other adapter on the seam).
 * apiBase is injectable for tests; production defaults to
 * https://api.dingtalk.com exactly as legacy.
 */

const DEFAULT_API_BASE = 'https://api.dingtalk.com';

export interface DingtalkCredentials {
  readonly appId: string;
  readonly appSecret: string;
  readonly robotCode: string;
}

async function postJSON(
  apiBase: string,
  path: string,
  token: string,
  body: unknown
): Promise<Record<string, unknown>> {
  const response = await fetch(`${apiBase}${path}`, {
    signal: AbortSignal.timeout(25_000),
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token !== '' ? { 'x-acs-dingtalk-access-token': token } : {})
    },
    body: JSON.stringify(body)
  });
  const raw = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('delivery_failed');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new Error('delivery_failed');
  return parsed as Record<string, unknown>;
}

/** Legacy handleSend: token → robot message send, exactly one attempt. */
export async function sendDingtalkMessage(
  credentials: DingtalkCredentials,
  delivery: Pick<OutboundDelivery, 'providerConversation' | 'text'>,
  apiBase: string = DEFAULT_API_BASE
): Promise<void> {
  const text = delivery.text.trim();
  const conversation = delivery.providerConversation.trim();
  if (text === '' || conversation === '') throw new Error('invalid_request');
  const tokenEnvelope = await postJSON(apiBase, '/v1.0/oauth2/accessToken', '', {
    appKey: credentials.appId,
    appSecret: credentials.appSecret
  });
  const accessToken =
    typeof tokenEnvelope['accessToken'] === 'string' ? tokenEnvelope['accessToken'] : '';
  if (accessToken === '') throw new Error('delivery_failed');
  const body: Record<string, unknown> = {
    robotCode: credentials.robotCode,
    msgKey: 'sampleText',
    msgParam: JSON.stringify({ content: text })
  };
  let path = '/v1.0/robot/oToMessages/batchSend';
  if (conversation.startsWith('cid:')) {
    path = '/v1.0/robot/groupMessages/send';
    body['openConversationId'] = conversation.slice('cid:'.length);
  } else {
    body['userIds'] = [
      conversation.startsWith('staff:') ? conversation.slice('staff:'.length) : conversation
    ];
  }
  const envelope = await postJSON(apiBase, path, accessToken, body);
  if (envelope['code'] !== 0) throw new Error('delivery_failed');
}

export interface DingtalkChannelAdapterOptions {
  credentials: ChannelCredentialsReader;
  /** Test seam: overrides the legacy default https://api.dingtalk.com. */
  apiBase?: string;
}

export function createDingtalkChannelAdapter(
  options: DingtalkChannelAdapterOptions
): ChannelAdapter {
  const { credentials } = options;
  const apiBase = options.apiBase ?? DEFAULT_API_BASE;
  return {
    provider: 'dingtalk',
    sender: {
      async send(delivery: OutboundDelivery): Promise<void> {
        const view = await credentials.resolve('dingtalk');
        if (view === null)
          throw new ChannelError(
            'channel_event_credentials',
            'DingTalk channel credentials are not configured.'
          );
        if (
          view.appId.trim() === '' ||
          view.appSecret.trim() === '' ||
          view.botOpenId.trim() === ''
        )
          throw new ChannelError(
            'channel_event_credentials',
            'DingTalk channel credentials are incomplete.'
          );
        return sendDingtalkMessage(
          { appId: view.appId, appSecret: view.appSecret, robotCode: view.botOpenId },
          delivery,
          apiBase
        );
      }
    }
  };
}
