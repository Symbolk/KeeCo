import type { AppStorePlan } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { resourcePermissionLabel, resourceSettingLabel } from './resourceLabels';

const copy = (value: string) => interfaceCopy(value);

export function ResourcePlanChanges({
  before,
  after,
  previousPolicy
}: {
  before: AppStorePlan;
  after: AppStorePlan;
  previousPolicy: string;
}) {
  const changes: string[] = [];
  if (previousPolicy !== after.versionPolicy)
    changes.push(
      copy(after.versionPolicy === 'fixed' ? '版本策略：固定版本' : '版本策略：跟随最新生效版本')
    );
  for (const node of after.graph) {
    const previous = before.graph.find((entry) => entry.itemId === node.itemId);
    const name = node.manifest.capabilities[0]?.name ?? node.itemId;
    if (!previous) changes.push(`${name}：${copy('新增依赖')}`);
    else if (previous.versionId !== node.versionId) changes.push(`${name}：${copy('版本变更')}`);
    for (const permission of node.manifest.permissions)
      if (!previous?.manifest.permissions.includes(permission))
        changes.push(`${name}：${copy('新增权限声明')} ${resourcePermissionLabel(permission)}`);
    for (const permission of previous?.manifest.permissions ?? [])
      if (!node.manifest.permissions.includes(permission))
        changes.push(`${name}：${copy('移除权限声明')} ${resourcePermissionLabel(permission)}`);
    for (const field of new Set([
      ...Object.keys(previous?.settings ?? {}),
      ...Object.keys(node.settings)
    ])) {
      if (JSON.stringify(previous?.settings[field]) !== JSON.stringify(node.settings[field])) {
        const manifest = node.manifest.configuration?.some((entry) => entry.key === field)
          ? node.manifest
          : (previous?.manifest ?? node.manifest);
        changes.push(`${name} · ${resourceSettingLabel(manifest, field)}：${copy('配置已修改')}`);
      }
    }
  }
  for (const node of before.graph)
    if (!after.graph.some((entry) => entry.itemId === node.itemId))
      changes.push(`${node.manifest.capabilities[0]?.name ?? node.itemId}：${copy('移除依赖')}`);
  return (
    <section aria-label={copy('计划变更')}>
      <h2>{copy('计划变更')}</h2>
      {changes.length ? (
        <ul>
          {changes.map((change, index) => (
            <li key={index}>{change}</li>
          ))}
        </ul>
      ) : (
        <p>{copy('配置与权限声明无变化。')}</p>
      )}
      <p>{copy('提交不授予新增权限。')}</p>
    </section>
  );
}
