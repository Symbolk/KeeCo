import type { AppStoreDetail } from '@keeco/shared/api/appStore';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';

const labels = {
  agent: '智能体',
  skill: '技能',
  workflow: '工作流',
  model: '模型',
  plugin: '插件'
} as const;

/** Display only: never infer composition from a name, domain or dependency. */
export function AppStoreCompositionTags({ detail }: { detail: AppStoreDetail }) {
  const types =
    detail.compositionTypes ??
    (detail.item.kind in labels ? [detail.item.kind as keyof typeof labels] : []);
  if (!types.length) return null;
  return (
    <span className="app-store-composition-tags">
      {[...new Set(types)].map((type) => (
        <span key={type}>{interfaceCopy(labels[type])}</span>
      ))}
    </span>
  );
}
