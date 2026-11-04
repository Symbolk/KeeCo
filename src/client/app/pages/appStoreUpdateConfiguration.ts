import type {
  AppStoreManifest,
  AppStorePlan,
  AppStorePlanInput,
  AppStoreVersion
} from '@keeco/contracts';

/** Preserve only settings declared by the target graph; never reset unknown dependency settings. */
export function appStoreUpdateConfiguration(
  itemId: string,
  version: AppStoreVersion,
  previous: AppStorePlan
): AppStorePlanInput['configuration'] {
  const configuration: AppStorePlanInput['configuration'] = [];
  const visited = new Map<string, string>();
  const visit = (id: string, versionId: string, manifest: AppStoreManifest) => {
    if (visited.has(id)) {
      if (visited.get(id) !== versionId) throw new Error('依赖版本冲突，无法更新。');
      return;
    }
    visited.set(id, versionId);
    const old = previous.graph.find((node) => node.itemId === id);
    const values: AppStorePlanInput['configuration'][number]['values'] = {};
    for (const field of manifest.configuration ?? []) {
      const value = old?.settings[field.key];
      if (
        value !== undefined &&
        (field.kind === 'secret-reference'
          ? value !== null && typeof value === 'object' && !Array.isArray(value)
          : field.kind === 'string-list'
            ? Array.isArray(value) && value.every((entry) => typeof entry === 'string')
            : typeof value === field.kind)
      )
        values[field.key] = value;
      else if (field.required) throw new Error('新版需要补充配置，暂不支持更新。');
    }
    if (Object.keys(values).length) configuration.push({ itemId: id, values });
    for (const dependency of manifest.dependencies ?? []) {
      const retained = previous.graph.find(
        (node) => node.itemId === dependency.itemId && node.versionId === dependency.versionId
      );
      // The browse API only exposes published heads, not arbitrary dependency revisions.
      if (!retained) throw new Error('新版依赖配置有变化，暂不支持更新。');
      visit(dependency.itemId, dependency.versionId, retained.manifest);
    }
  };
  visit(itemId, version.id, version.manifest);
  return configuration;
}
