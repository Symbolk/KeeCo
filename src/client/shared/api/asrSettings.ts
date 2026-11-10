import { apiQuery, apiUpdate } from './client';
import type { AsrConfigValue } from './asrStream';

export type AsrProviderKey = 'xfyun_rtasr' | 'aliyun_dashscope' | 'openai_compatible';

export const asrProviderKeys: AsrProviderKey[] = [
  'xfyun_rtasr',
  'aliyun_dashscope',
  'openai_compatible'
];

/** 每个供应商的配置字段；secret=true 的字段后端加密存储、读取时脱敏 */
export const asrProviderFields: Record<
  AsrProviderKey,
  Array<{ name: string; secret?: boolean; required?: boolean; placeholder?: string }>
> = {
  xfyun_rtasr: [
    { name: 'appId', required: true },
    { name: 'apiKey', secret: true, required: true }
  ],
  aliyun_dashscope: [{ name: 'apiKey', secret: true, required: true }],
  openai_compatible: [
    { name: 'baseUrl', required: true, placeholder: 'wss://…' },
    { name: 'apiKey', secret: true, required: true },
    { name: 'model' },
    { name: 'language', placeholder: 'zh' }
  ]
};

export interface AsrSettings {
  enabled: boolean;
  provider: AsrProviderKey | '';
  /** Non-secret text or the server's configured/last4 secret mask. */
  providerConfig: Record<string, AsrConfigValue>;
  updatedAt?: string;
}

export interface UpdateAsrSettingsRequest {
  enabled: boolean;
  provider: AsrProviderKey;
  /** 同一供应商保留未提交字段；空文本清除普通字段，空密钥保留原凭据 */
  providerConfig: Record<string, string>;
}

export const asrSettingsApi = {
  get: (tenantId: string) =>
    apiQuery<AsrSettings>('/api/center/v1/settings/asr', { query: { tenantId } }),
  update: (tenantId: string, body: UpdateAsrSettingsRequest) =>
    apiUpdate<AsrSettings>('/api/center/v1/settings/asr/update', body, { query: { tenantId } })
};
