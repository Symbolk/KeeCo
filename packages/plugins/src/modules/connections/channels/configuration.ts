import { channelGrantFromPayload, type ChannelProvider } from '@keeco/channels';
import { z } from 'zod';

const text = (title: string, description: string, secret = false) =>
  z
    .string()
    .max(8192)
    .meta({ title, description, ...(secret ? { writeOnly: true } : {}) });
export const channelConfigurationFields = {
  appId: text('应用 ID', '渠道应用标识；Telegram 的此字段为 Bot Token。'),
  appSecret: text('应用密钥', '由渠道开放平台签发；留空保持已保存值。', true),
  verificationToken: text('回调校验 Token', '用于验证入站事件。留空保持已保存值。', true),
  encryptKey: text('回调加密密钥', '由渠道开放平台配置；不回显已有密钥。', true),
  botOpenId: text('机器人标识', '飞书为机器人 Open ID，钉钉为 robotCode。'),
  groupMentions: z
    .boolean()
    .meta({ title: '响应群聊中的提及', description: '飞书群聊需要同时填写机器人 Open ID。' }),
  timestampWindowSec: z
    .number()
    .int()
    .min(0)
    .max(86400)
    .meta({ title: '签名时间窗口（秒）', description: '飞书签名校验使用；0 使用适配器默认窗口。' }),
  agentId: z
    .number()
    .int()
    .min(1)
    .max(Number.MAX_SAFE_INTEGER)
    .meta({ title: '企业微信 Agent ID', description: '应用消息发送需要的企业微信 Agent ID。' })
};
const providerFields: Record<ChannelProvider, (keyof typeof channelConfigurationFields)[]> = {
  feishu: [
    'appId',
    'appSecret',
    'verificationToken',
    'encryptKey',
    'botOpenId',
    'groupMentions',
    'timestampWindowSec'
  ],
  wecom: ['appId', 'appSecret', 'verificationToken', 'encryptKey', 'agentId'],
  wechat: ['appId', 'appSecret', 'verificationToken', 'encryptKey'],
  dingtalk: ['appId', 'appSecret', 'botOpenId'],
  telegram: ['appId']
};
export function channelProvider(key: string): ChannelProvider | undefined {
  if (key === 'feishu') return 'feishu';
  const name = key.replace(/-channel$/, '');
  return key.endsWith('-channel') && Object.hasOwn(providerFields, name)
    ? (name as ChannelProvider)
    : undefined;
}
function channelSchema(provider: ChannelProvider) {
  return z
    .strictObject(
      Object.fromEntries(
        providerFields[provider].map((field) => [
          field,
          provider === 'telegram' && field === 'appId'
            ? text('Bot Token', '从 BotFather 获取；只写入加密凭据库，不回显。', true)
            : channelConfigurationFields[field]
        ])
      )
    )
    .partial();
}
export function publicChannel(provider: ChannelProvider, payload: unknown, writable: boolean) {
  const grant = channelGrantFromPayload(payload) ?? channelGrantFromPayload({})!;
  const record = grant as unknown as Record<string, unknown>;
  const schema = z.toJSONSchema(channelSchema(provider), { io: 'input' });
  const properties = schema.properties as Record<string, { writeOnly?: boolean }>;
  const fields = Object.keys(properties);
  const values = Object.fromEntries(
    fields.filter((field) => !properties[field]?.writeOnly).map((field) => [field, record[field]])
  );
  return {
    scope: 'tenant',
    title: '渠道凭据',
    writable,
    configured: payload !== undefined,
    schema,
    values,
    effectiveValues: values,
    configuredFields:
      payload === undefined
        ? []
        : fields.filter((field) => record[field] !== '' && record[field] !== 0),
    secretFieldsSet: fields.filter(
      (field) => properties[field]?.writeOnly && Boolean(record[field])
    ),
    controlVersion: channelConfigurationVersion(payload),
    applyOutcome: 'applied'
  };
}
export function channelConfigurationVersion(payload: unknown) {
  const value = (payload as Record<string, unknown> | undefined)?.['configurationVersion'];
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 1;
}
export function mergeChannel(
  provider: ChannelProvider,
  current: unknown,
  values: Record<string, unknown>,
  invalid: (message: string) => Error
) {
  const fields = providerFields[provider];
  const parsed = channelSchema(provider).safeParse(
    Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null))
  );
  if (
    !parsed.success ||
    Object.keys(values).some((field) => !fields.includes(field as (typeof fields)[number]))
  )
    throw invalid('请检查渠道配置的字段、类型和取值范围。');
  const next = {
    ...(channelGrantFromPayload(current) ?? channelGrantFromPayload({})!)
  } as unknown as Record<string, unknown>;
  for (const [field, value] of Object.entries(values))
    next[field] =
      value === null
        ? field === 'groupMentions'
          ? false
          : field === 'timestampWindowSec' || field === 'agentId'
            ? 0
            : ''
        : value;
  const required =
    provider === 'telegram'
      ? ['appId']
      : [
          'appId',
          'appSecret',
          ...(provider === 'dingtalk' ? ['botOpenId'] : []),
          ...(provider === 'wecom' ? ['verificationToken', 'encryptKey'] : [])
        ];
  if (required.some((field) => typeof next[field] !== 'string' || !(next[field] as string).trim()))
    throw invalid('请填写应用标识及必需的渠道凭据。');
  if (provider === 'wecom' && !next['agentId']) throw invalid('企业微信必须填写 Agent ID。');
  if (
    (provider === 'wecom' || provider === 'wechat') &&
    next['encryptKey'] &&
    !/^[A-Za-z0-9+/]{43}$/.test(String(next['encryptKey']))
  )
    throw invalid('回调加密密钥必须是渠道签发的 43 位 EncodingAESKey。');
  if (provider === 'wechat' && next['encryptKey'] && !next['verificationToken'])
    throw invalid('微信加密回调需要同时填写校验 Token。');
  if (provider === 'feishu' && next['groupMentions'] && !next['botOpenId'])
    throw invalid('启用群聊提及前请填写机器人 Open ID。');
  return { ...next, configurationVersion: channelConfigurationVersion(current) + 1 };
}
