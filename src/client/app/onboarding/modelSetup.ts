import {
  selfMaasProvidersApi,
  selfMaasCatalogApi,
  runtimeModelPreferenceApi
} from '@keeco/shared/api';

export type SetupProtocol = 'openai.chat' | 'anthropic.messages';
export class SetupConnectionError extends Error {}
export interface ModelSetupValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  upstreamModelId: string;
  protocol: SetupProtocol;
}

/** Keep successful writes across retries; never persist credentials in browser storage. */
export interface SetupProgress {
  providerKey: string;
  providerId?: string;
  modelId?: string;
}

export async function saveModelSetup(
  values: ModelSetupValues,
  progress: SetupProgress,
  onStage: (stage: string) => void,
  isCurrent: () => boolean = () => true
) {
  const checkCurrent = () => {
    if (!isCurrent()) throw new Error('setup_context_changed');
  };
  checkCurrent();
  onStage('保存连接');
  const provider = {
    name: values.name.trim(),
    baseUrl: values.baseUrl.trim().replace(/\/+$/, ''),
    ...(values.apiKey.trim() ? { apiKey: values.apiKey.trim() } : {})
  };
  if (progress.providerId) {
    await selfMaasProvidersApi.update(progress.providerId, provider);
  } else {
    const created = await selfMaasProvidersApi.create({
      ...provider,
      providerKey: progress.providerKey,
      apiKey: values.apiKey.trim()
    });
    progress.providerId = created.id;
  }
  checkCurrent();
  onStage('测试模型连接');
  const test = await selfMaasProvidersApi.testConnection({
    providerId: progress.providerId,
    upstreamModelId: values.upstreamModelId.trim(),
    protocol: values.protocol
  });
  checkCurrent();
  if (test.status !== 'passed') {
    const reasons: Record<string, string> = {
      auth_rejected: '密钥未通过验证，请检查密钥与访问权限。',
      endpoint_missing: '未找到模型或接口，请检查服务地址、模型名称和协议。',
      network_error: '无法连接模型服务，请检查地址或稍后重试。',
      upstream_error: '模型服务暂时不可用，请稍后重试。',
      client_error: '服务拒绝了测试请求，请检查模型名称、协议、额度及模型权限。'
    };
    throw new SetupConnectionError(
      reasons[test.failureKind ?? ''] ?? '连接测试未通过，请检查配置后重试。'
    );
  }
  onStage('设置默认模型');
  const model = {
    providerId: progress.providerId,
    modelId: progress.providerKey,
    upstreamModelId: values.upstreamModelId.trim(),
    displayName: values.upstreamModelId.trim(),
    modelTypes: ['text'],
    protocol: values.protocol
  };
  if (progress.modelId) {
    await selfMaasCatalogApi.update(progress.modelId, model);
  } else {
    const created = await selfMaasCatalogApi.create(model);
    progress.modelId = created.id;
  }
  checkCurrent();
  await runtimeModelPreferenceApi.update({
    modelScope: 'personal',
    defaultModelId: progress.modelId,
    defaultModelName: model.displayName
  });
  checkCurrent();
}

export function setupStorageKey(userId: string, tenantId: string) {
  return `keeco.model-setup.v1:${tenantId}:${userId}`;
}
