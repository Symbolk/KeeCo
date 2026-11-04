import { selfMaasProvidersApi, selfMaasCatalogApi } from '@keeco/shared/api';
import { apiCommand } from '@keeco/shared/api/client';
import type { DiscoveredProviderModel } from '@keeco/shared/api/types';
import { checkModelReadiness } from './modelReadiness';

export type SetupProtocol = 'openai.chat' | 'anthropic.messages';
export class SetupConnectionError extends Error {}
export interface ModelSetupValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  upstreamModelId: string;
  protocol: SetupProtocol;
}
/** Successful writes survive retries in memory; credentials never enter browser storage. */
export interface SetupProgress {
  providerKey: string;
  providerId?: string;
  modelId?: string;
}

/** Discovery uses the same persisted, encrypted connection contract as submission. */
export async function saveModelSetupConnection(values: ModelSetupValues, progress: SetupProgress) {
  const baseUrl = values.baseUrl.trim().replace(/\/+$/, '');
  const provider = {
    name: values.name?.trim() || new URL(baseUrl).hostname,
    baseUrl,
    ...(values.apiKey?.trim() ? { apiKey: values.apiKey.trim() } : {})
  };
  if (progress.providerId) await selfMaasProvidersApi.update(progress.providerId, provider);
  else
    progress.providerId = (
      await selfMaasProvidersApi.create({
        ...provider,
        providerKey: progress.providerKey,
        apiKey: values.apiKey.trim()
      })
    ).id;
  return progress.providerId;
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
  onStage('保存连接…');
  const providerId = await saveModelSetupConnection(values, progress);
  checkCurrent();
  let candidates = [values.upstreamModelId?.trim()].filter(Boolean);
  let discoveredModels: DiscoveredProviderModel[] = [];
  if (!candidates.length) {
    onStage('读取可用模型…');
    try {
      const discovered = await selfMaasProvidersApi.discoverModels(providerId, values.protocol);
      discoveredModels = discovered.data;
      // Discovery is advisory. Only real language inference can mark a candidate usable.
      candidates = [...new Set(discovered.data.map((model) => model.id))]
        .filter((id) => !/(embed|rerank|whisper|tts|dall-e|image|moderation)/i.test(id))
        .slice(0, 3);
    } catch {
      throw new SetupConnectionError('无法自动读取模型，请填写模型名称 后重试。');
    }
    if (!candidates.length)
      throw new SetupConnectionError('未找到可用的对话模型，请填写模型名称 后重试。');
  }
  for (const upstreamModelId of candidates) {
    checkCurrent();
    const metadata = discoveredModels.find((model) => model.id === upstreamModelId);
    const model = {
      providerId,
      modelId: progress.providerKey,
      upstreamModelId,
      name: metadata?.displayName || upstreamModelId,
      ...(metadata?.contextLength ? { contextLength: metadata.contextLength } : {}),
      ...(metadata?.maxOutputTokens ? { maxOutputTokens: metadata.maxOutputTokens } : {}),
      modelTypes: ['text'],
      protocol: values.protocol
    };
    onStage('验证模型…');
    if (progress.modelId) await selfMaasCatalogApi.update(progress.modelId, model);
    else progress.modelId = (await selfMaasCatalogApi.create(model)).id;
    checkCurrent();
    const checked = await checkModelReadiness(progress.modelId);
    checkCurrent();
    if (checked.status !== 'available') continue;
    onStage('设置默认模型…');
    await apiCommand('/api/self/v1/models/default', {
      defaultModelId: progress.modelId
    });
    checkCurrent();
    return;
  }
  throw new SetupConnectionError(
    values.upstreamModelId?.trim()
      ? '模型验证未通过，请检查 服务地址、访问密钥、模型名称、接口格式及可用额度后重试。'
      : '自动验证未通过，请填写可用的模型名称，或检查 服务地址与访问密钥 后重试。'
  );
}
