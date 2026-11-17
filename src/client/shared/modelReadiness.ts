import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { apiCommand } from '@keeco/shared/api/client';
import type { UserDefaultModel } from './hooks/useUserDefaultModel';

export interface ModelReadiness extends UserDefaultModel {
  status: 'empty' | 'available' | 'unavailable';
  checkedModelId?: string;
  failure?: { code: string; status?: number };
}

export function modelCheckFailure({ failure }: ModelReadiness): string {
  const code = failure?.code;
  const status = failure?.status;
  let message = '模型验证失败，请检查连接或选择其他模型。';
  if (code === 'provider_authentication_failed' || status === 401)
    message = '密钥验证失败，请更换 API Key 后重试。';
  else if (code === 'provider_output_capacity_unknown')
    message = '请在该模型配置中填写服务商支持的最大输出 Token 数，再次验证。';
  else if (code === 'provider_subscription_invalid' || status === 402)
    message = '模型服务的订阅或额度不可用，请检查套餐状态。';
  else if (
    code === 'provider_permission_denied' ||
    code === 'model_not_authorized' ||
    status === 403
  )
    message = '当前账号无权使用这个模型，请选择已获授权的模型。';
  else if (code === 'modelhub_credential_unavailable')
    message = '无法读取已保存的密钥，请重新输入。';
  else if (code === 'provider_timeout') message = '模型服务响应超时，请稍后重试。';
  else if (code === 'provider_unreachable') message = '无法连接模型服务，请检查网络和服务地址。';
  else if (status === 429) message = '模型服务限制了请求，请稍后重试或检查可用额度。';
  else if (status === 404 || code === 'modelhub_not_found')
    message = '找不到模型或接口，请检查模型名称和服务地址。';
  else if (status === 400 || status === 422)
    message = '模型服务拒绝了请求，请检查模型名称和接口格式。';
  else if (status && status >= 500) message = '模型服务暂时不可用，请稍后重试。';
  return status && Number.isInteger(status) && status >= 400 && status <= 599
    ? interfaceCopy('{{message}}（HTTP {{status}}）', { message: interfaceCopy(message), status })
    : interfaceCopy(message);
}

/** Server resolves identity, grants and credentials; no provider request leaves the UI. */
export function checkModelReadiness(modelId?: string): Promise<ModelReadiness> {
  return apiCommand<ModelReadiness>('/api/v1/models/check', modelId ? { modelId } : {});
}

/** The write has already committed. Report a failed check without prompting a second save. */
export async function checkSavedChatModel(modelId: string, warn: (message: string) => void) {
  try {
    const result = await checkModelReadiness(modelId);
    if (result.status !== 'available')
      warn(interfaceCopy('配置已保存。') + modelCheckFailure(result));
  } catch {
    warn(interfaceCopy('配置已保存，未能完成会话验证。'));
  }
}
