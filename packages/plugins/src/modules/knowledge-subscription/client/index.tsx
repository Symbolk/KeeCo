import type { CatalogDetailProvider } from '@keeco/shared/pluginUI/catalogDetail';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { KnowledgePlanManager } from './KnowledgeSubscriptionPlans';

export const knowledgeSubscriptionCatalogDetail: CatalogDetailProvider = ({
  pkg,
  enabledId,
  matchingIds,
  localOwner
}) => {
  if ((pkg.hostKey ?? pkg.builtin) !== 'knowledge-subscription') return;
  const available = !pkg.hostRequirement && localOwner;
  return {
    accountLayout: true,
    ...(available && enabledId && { body: <KnowledgePlanManager /> }),
    ...(available &&
      !enabledId &&
      matchingIds.length > 0 && {
        enablePrompt: {
          title: copy('订阅方案'),
          label: copy('启用知识订阅'),
          description: copy(
            '启用后，在这里选择新闻来源和关注点。生成简报时会访问所选来源的公开页面。'
          )
        }
      })
  };
};

export { useKnowledgePlans, KnowledgePlanPicker } from './KnowledgeSubscriptionPlans';

export { knowledgeSelectionEditor, useKnowledgeSessionOptions } from './sessionOptions';
