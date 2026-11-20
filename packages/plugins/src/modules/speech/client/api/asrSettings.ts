import { apiQuery, apiUpdate } from '@keeco/shared/api/client';
import {
  type AsrProviderKey,
  type AsrSettings,
  type UpdateAsrSettingsRequest
} from '@keeco/shared/api/types/asrSettings';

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

export const asrSettingsApi = {
  get: (tenantId: string) =>
    apiQuery<AsrSettings>('/api/center/v1/settings/asr', { query: { tenantId } }),
  update: (tenantId: string, body: UpdateAsrSettingsRequest) =>
    apiUpdate<AsrSettings>('/api/center/v1/settings/asr/update', body, { query: { tenantId } })
};
export type {
  AsrProviderKey,
  AsrSettings,
  UpdateAsrSettingsRequest
} from '@keeco/shared/api/types/asrSettings';
