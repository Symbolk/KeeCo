import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import type { CollaborationRunActivityView } from '@keeco/shared/api';
import { presentCollaborationRunActivity } from './collaborationRunActivityItems';
import { pluginLifecyclePresentation } from './pluginLifecyclePresentation';

// The lifetime key, not the package name, separates detach/reattach cycles.
// Keep every invocation; only repeated revisions of the same activity collapse.
export function pluginUsageGroups(activities: CollaborationRunActivityView[]) {
  const latest = new Map<string, CollaborationRunActivityView>();
  for (const activity of activities) {
    if (!activity.activityId) continue;
    const previous = latest.get(activity.activityId);
    if (!previous || (activity.revision ?? 0) > (previous.revision ?? 0))
      latest.set(activity.activityId, activity);
  }
  const groups = new Map<string, CollaborationRunActivityView[]>();
  for (const activity of latest.values()) {
    const usageId = activity.usageId ?? activity.lifecycle?.usageId;
    if (!usageId) continue;
    groups.set(usageId, [...(groups.get(usageId) ?? []), activity]);
  }
  return [...groups].map(([id, entries]) => {
    entries.sort((left, right) => (left.startedAt ?? '').localeCompare(right.startedAt ?? ''));
    return {
      id,
      entries,
      title: entries.find((entry) => entry.lifecycle)?.title || interfaceCopy('插件使用'),
      calls: entries.filter((entry) => !entry.lifecycle).length,
      attention: entries.some((entry) => entry.lifecycle?.settlement === 'attention_required')
    };
  });
}

export function PluginUsageDetails({ activities }: { activities: CollaborationRunActivityView[] }) {
  useInterfaceLanguage();
  const groups = pluginUsageGroups(activities);
  if (!groups.length) return null;
  return (
    <section className="agent-home-plugin-usages" aria-label={interfaceCopy('插件使用与清理')}>
      <h3>{interfaceCopy('插件使用与清理')}</h3>
      {groups.map((group, index) => (
        <Disclosure key={group.id} open={group.attention || undefined}>
          <Disclosure.Summary>
            {group.title} {interfaceCopy(' · 使用 ')}
            {index + 1} · {group.calls} {interfaceCopy(' 次调用')}
            {group.attention ? <strong> {interfaceCopy(' · 清理待确认')}</strong> : null}
          </Disclosure.Summary>
          <ol>
            {group.entries.map((activity) => {
              const lifecycle = pluginLifecyclePresentation(activity);
              const presentation = lifecycle ?? presentCollaborationRunActivity(activity);
              return (
                <li key={activity.activityId}>
                  <strong>{presentation.title}</strong>
                  <p>{presentation.detail}</p>
                  {lifecycle ? (
                    <Disclosure>
                      <Disclosure.Summary>
                        {interfaceCopy('生命周期记录（')}
                        {lifecycle.milestones.length}）
                      </Disclosure.Summary>
                      <ol>
                        {lifecycle.milestones.map((milestone) => (
                          <li key={milestone.revision}>
                            <time dateTime={milestone.occurredAt}>
                              {new Date(milestone.occurredAt).toLocaleTimeString(interfaceLocale())}
                            </time>
                            {' · '}
                            {milestone.label}
                            {milestone.settlement === 'attention_required'
                              ? interfaceCopy(' · 待确认')
                              : ''}
                          </li>
                        ))}
                      </ol>
                    </Disclosure>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </Disclosure>
      ))}
    </section>
  );
}
