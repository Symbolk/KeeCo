import {
  channelCredentialKey,
  channelGrantFromPayload,
  type ChannelProvider
} from '@keeco/channels';
import {
  isPlatformPluginSettingsKey,
  platformPluginConfiguration,
  type AppConfig
} from '@keeco/config';
import type { CredentialStore, PgCredentialStore } from '@keeco/credentials';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { assertTenantContext, pluginFail, PluginHttpError, pluginProblem } from './plugin-http.js';

type Actor = { tenantId: string; userId: string };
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
function channelProvider(key: string): ChannelProvider | undefined {
  if (key === 'feishu') return 'feishu';
  const name = key.replace(/-channel$/, '');
  return key.endsWith('-channel') && Object.hasOwn(providerFields, name)
    ? (name as ChannelProvider)
    : undefined;
}
export function onlinePluginConfigurationKey(document: {
  product: { sourceNamespace: string; packageKey: string };
}) {
  const { sourceNamespace, packageKey } = document.product;
  return sourceNamespace === 'bundled' &&
    (isPlatformPluginSettingsKey(packageKey) || channelProvider(packageKey))
    ? packageKey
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
function publicChannel(provider: ChannelProvider, payload: unknown, writable: boolean) {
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
    controlVersion: version(payload),
    applyOutcome: 'applied'
  };
}
function version(payload: unknown) {
  const value = (payload as Record<string, unknown> | undefined)?.['configurationVersion'];
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 1;
}
function mergeChannel(
  provider: ChannelProvider,
  current: unknown,
  values: Record<string, unknown>
) {
  const fields = providerFields[provider];
  const parsed = channelSchema(provider).safeParse(
    Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null))
  );
  if (
    !parsed.success ||
    Object.keys(values).some((field) => !fields.includes(field as (typeof fields)[number]))
  )
    throw pluginFail.invalid('请检查渠道配置的字段、类型和取值范围。');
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
    throw pluginFail.invalid('请填写应用标识及必需的渠道凭据。');
  if (provider === 'wecom' && !next['agentId'])
    throw pluginFail.invalid('企业微信必须填写 Agent ID。');
  if (
    (provider === 'wecom' || provider === 'wechat') &&
    next['encryptKey'] &&
    !/^[A-Za-z0-9+/]{43}$/.test(String(next['encryptKey']))
  )
    throw pluginFail.invalid('回调加密密钥必须是渠道签发的 43 位 EncodingAESKey。');
  if (provider === 'wechat' && next['encryptKey'] && !next['verificationToken'])
    throw pluginFail.invalid('微信加密回调需要同时填写校验 Token。');
  if (provider === 'feishu' && next['groupMentions'] && !next['botOpenId'])
    throw pluginFail.invalid('启用群聊提及前请填写机器人 Open ID。');
  return { ...next, configurationVersion: version(current) + 1 };
}

/** Online management for registered built-in Cordis resources. Community
 * installations continue through their existing versioned lifecycle owner. */
export function registerPluginOnlineConfiguration(
  app: FastifyInstance,
  options: {
    config: AppConfig;
    credentials: CredentialStore | null;
    writableCredentials: PgCredentialStore | null;
    authorize: (actor: Actor, permission: string) => Promise<boolean>;
    resolveActor: (request: FastifyRequest) => Actor | null;
  }
) {
  void app.register(async (scope) => {
    scope.setErrorHandler((error, request, reply) => {
      if (error instanceof PluginHttpError) return pluginProblem(reply, request, error);
      // Never echo validation input, connection strings or decryption errors.
      return reply.code(503).send({
        error: {
          code: 'plugin_configuration_unavailable',
          message: '配置存储或加密服务不可用，请联系平台管理员。'
        }
      });
    });
    const access = async (request: FastifyRequest) => {
      const actor = options.resolveActor(request);
      if (!actor)
        throw new PluginHttpError(401, 'plugin_management_permission_denied', '请先登录。');
      assertTenantContext(request, actor.tenantId);
      if (!(await options.authorize(actor, 'plugin.manage'))) throw pluginFail.denied();
      const key = (request.params as { key: string }).key;
      const provider = channelProvider(key);
      if (!provider && !isPlatformPluginSettingsKey(key)) throw pluginFail.notFound();
      const platform = await options.authorize(actor, 'platform.catalog.manage');
      if (!provider && !platform) throw pluginFail.denied();
      if (provider) {
        const sole = await options.credentials?.readSole(channelCredentialKey(provider));
        if (sole && sole.tenantId !== actor.tenantId) throw pluginFail.denied();
        // Global ingress is not yet keyed by enterprise. Only the platform
        // owner may claim an empty route; the owning enterprise can rotate it.
        if (!sole && !platform) throw pluginFail.denied();
      }
      return { actor, key, provider };
    };
    const view = async (key: string, provider: ChannelProvider | undefined, actor: Actor) => {
      if (provider)
        return publicChannel(
          provider,
          await options.credentials?.readRecord(actor.tenantId, channelCredentialKey(provider)),
          !!options.writableCredentials
        );
      const store = platformPluginConfiguration(options.config);
      if (!store || !isPlatformPluginSettingsKey(key)) throw pluginFail.notConfigured();
      return store.view(key);
    };
    scope.get('/api/v1/plugin-configuration/online/:key', async (request) => {
      const { actor, key, provider } = await access(request);
      return view(key, provider, actor);
    });
    scope.post('/api/v1/plugin-configuration/online/:key', async (request) => {
      const { actor, key, provider } = await access(request);
      const parsed = z
        .strictObject({
          values: z.record(z.string(), z.unknown()),
          expectedControlVersion: z.number().int().positive(),
          validateOnly: z.boolean().default(false)
        })
        .safeParse(request.body);
      if (!parsed.success) throw pluginFail.invalid('需要配置字段和当前配置版本。');
      const { values, expectedControlVersion, validateOnly } = parsed.data;
      if (provider) {
        const store = options.writableCredentials;
        if (!store) throw pluginFail.notConfigured();
        const credentialKey = channelCredentialKey(provider);
        const legacy = await options.credentials?.readRecord(actor.tenantId, credentialKey);
        await store.modifyRecord(
          actor.tenantId,
          credentialKey,
          (current) => {
            const prior = current ?? legacy;
            if (version(prior) !== expectedControlVersion)
              throw pluginFail.conflict('配置已更新，请刷新后重试。');
            const next = mergeChannel(provider, prior, values);
            return validateOnly ? undefined : next;
          },
          true
        );
        return view(key, provider, actor);
      }
      const store = platformPluginConfiguration(options.config);
      if (!store || !isPlatformPluginSettingsKey(key)) throw pluginFail.notConfigured();
      try {
        return await store.change(key, values, expectedControlVersion, validateOnly);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        const safe = [
          '配置已被其他管理员更新，请刷新后重试。',
          '续期间隔必须小于租约有效期。',
          '配置字段或字段之间的约束不正确。',
          '配置包含未声明字段。',
          '配置正在保存或配置目录不可写，请稍后重试或联系平台管理员。',
          '尚未配置受控主密钥或持久化配置路径，不能在线保存。'
        ];
        if (safe.includes(message)) throw pluginFail.conflict(message);
        throw error;
      }
    });
  });
}
