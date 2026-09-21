import { parseAgentSpec, type AgentSpec } from '@tlaic/shared/agent-lifecycle';
import type { AuthorizedModelAuthoringView } from '@tlaic/shared/api';
import { hasEmployeeCallableTrigger } from './agentDraftFactory';
import { isUnresolvedStudioModelDependency, readModelDependencyId } from './conversationalTemplate';

export interface PublishBlocker {
  code: string;
  message: string;
}

export type ReadinessPurpose = 'publish' | 'debug' | 'version';

/**
 * Strong gates for publish / build / debug snapshot — not applied to draft save.
 */
export function collectPublishBlockers(input: {
  spec: AgentSpec;
  models: AuthorizedModelAuthoringView[];
  hasCompatibleModelRevision: boolean;
  revisionsLoading?: boolean;
  revisionsError?: boolean;
  purpose?: ReadinessPurpose;
}): PublishBlocker[] {
  const blockers: PublishBlocker[] = [];
  const purpose = input.purpose ?? 'publish';
  const beforeAction = {
    publish: '发布前',
    debug: '试运行前',
    version: '生成版本前'
  }[purpose];
  const retryAction = {
    publish: '发布',
    debug: '试运行',
    version: '生成版本'
  }[purpose];
  const name = input.spec.metadata.name.trim();
  if (!name) {
    blockers.push({ code: 'name_required', message: `${beforeAction}请填写名称` });
  }
  const prompt = input.spec.instructions.system.trim();
  const goal = (input.spec.metadata.description ?? '').trim();
  if (!prompt && !goal) {
    blockers.push({
      code: 'prompt_required',
      message: `${beforeAction}请填写简介或系统提示词`
    });
  }

  if (!hasEmployeeCallableTrigger(input.spec)) {
    blockers.push({
      code: 'employee_callable_trigger_required',
      message: `${beforeAction}请配置对话、手动或 HTTP 调用入口`
    });
  }

  const requiresModel = input.spec.graph.nodes.some(({ kind }) => kind === 'AgentStep');
  if (requiresModel) {
    const dependencyId = readModelDependencyId(input.spec);
    if (isUnresolvedStudioModelDependency(dependencyId)) {
      blockers.push({ code: 'model_required', message: `${beforeAction}请选择模型` });
    } else {
      const model = input.models.find(
        ({ modelCatalogId }) =>
          modelCatalogId === dependencyId || modelCatalogId?.toLowerCase() === dependencyId
      );
      if (!model?.modelCatalogId || !model.modelId) {
        blockers.push({ code: 'model_required', message: `${beforeAction}请选择模型` });
      } else if (input.revisionsLoading) {
        blockers.push({
          code: 'model_revision_loading',
          message: `正在加载模型调用通道，请稍后再${retryAction}`
        });
      } else if (input.revisionsError) {
        blockers.push({
          code: 'model_revision_error',
          message: '模型调用通道暂时不可用，请稍后重试'
        });
      } else if (!input.hasCompatibleModelRevision) {
        blockers.push({
          code: 'model_revision_missing',
          message: '所选模型暂不支持智能体对话调用，请更换模型'
        });
      }
    }
  }

  try {
    parseAgentSpec(input.spec);
  } catch (error) {
    blockers.push({
      code: 'agent_spec_invalid',
      message:
        error instanceof Error
          ? `${beforeAction}配置未通过校验：${error.message}`
          : `${beforeAction}配置未通过校验`
    });
  }

  return blockers;
}
