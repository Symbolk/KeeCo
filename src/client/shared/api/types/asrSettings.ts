import type { AsrConfigValue } from '@keeco/shared/api/types/asrStream';

export type AsrProviderKey = 'xfyun_rtasr' | 'aliyun_dashscope' | 'openai_compatible';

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
