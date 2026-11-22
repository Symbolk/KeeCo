import type { AssetText } from '@keeco/contracts';
import type { AsrProviderKey } from '@keeco/shared/api/types/asrSettings';

export type ASRStreamEvent =
  | { type: 'ready' }
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  | { type: 'error'; message: string; retryable?: boolean }
  | { type: 'ended' };

export type AsrPreferenceMode = 'browser' | 'stream';

/** 敏感字段（如 apiKey）的脱敏视图：只说明是否已配置及尾 4 位 */
export interface AsrSecretMask {
  configured: boolean;
  last4?: string;
}

export type AsrConfigValue = string | AsrSecretMask;

/** 用户级流式识别配置；providerConfig 中非敏感字段为明文，敏感字段为脱敏对象 */
export interface AsrPreference {
  availableProviders?: AsrProviderKey[];
  availableModes?: AsrPreferenceMode[];
  mode: AsrPreferenceMode;
  provider?: string;
  providerConfig?: Record<string, AsrConfigValue>;
  /** 个人配置是否完整（完整时优先于租户配置） */
  configured?: boolean;
}

export interface UpdateAsrPreferenceRequest {
  mode: AsrPreferenceMode;
  /** 只提交有值（非空）的字段；secret 字段留空表示保留已保存值 */
  provider?: string;
  providerConfig?: Record<string, string>;
}

export interface SpeechModelChoice {
  modelTypes?: readonly string[];
  modelFeatures?: readonly string[];
  enterpriseBinding?: string;
  modelOrigin?: import('@keeco/contracts').ModelOrigin;
  modelId: string;
  name: AssetText;
  source: AssetText;
}
