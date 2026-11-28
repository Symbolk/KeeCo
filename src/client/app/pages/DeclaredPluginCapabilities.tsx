import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState } from 'react';
import { pluginPublicActions } from '@keeco/contracts';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { PluginPackage } from './pluginLibraryPresentation';
import './DeclaredPluginCapabilities.css';

type Action = NonNullable<PluginPackage['publicActions']>[number];

function localized<T>(value: T & { translations?: Record<string, T> }, language: string): T {
  return value.translations?.[language] ?? value.translations?.[language.split('-')[0]!] ?? value;
}

function actionsOf(pkg: PluginPackage) {
  return pkg.publicActions ?? pluginPublicActions(pkg.declaredCapabilities ?? []);
}

function ActionList({ actions, language }: { actions: Action[]; language: string }) {
  return (
    <ul className="plugin-action-list">
      {actions.map((action) => {
        const { title, description, requirements } = localized(action, language);
        return (
          <li key={action.id}>
            <strong>{title}</strong>
            <div>
              {description !== title && <p>{description}</p>}
              {requirements && <p className="plugin-action-requirement">{requirements}</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function DeclaredPluginCapabilities({
  pkg,
  compact = false
}: {
  pkg: PluginPackage;
  compact?: boolean;
}) {
  const language = useInterfaceLanguage();
  const [search, setSearch] = useState('');
  const query = search.trim().toLocaleLowerCase();
  const actions = actionsOf(pkg);
  const remaining = new Map(actions.map((action) => [action.id, action]));
  const declared = pkg.capabilityGroups ?? [];
  const groups = declared.map((group) => {
    const { title, summary } = localized(group, language);
    const members = group.capabilities.flatMap((id) => {
      const action = remaining.get(id);
      remaining.delete(id);
      return action ? [action] : [];
    });
    return { key: group.id, title, summary, members };
  });
  if (remaining.size)
    groups.push({
      key: '',
      title: copy('其他功能'),
      summary: '',
      members: [...remaining.values()]
    });
  const results = groups
    .map((group) => ({
      ...group,
      members:
        !query ||
        (declared.length && (group.title + ' ' + group.summary).toLocaleLowerCase().includes(query))
          ? group.members
          : group.members.filter((action) => {
              const label = localized(action, language);
              return [
                label.title,
                label.description,
                label.requirements,
                action.id,
                ...(action.implementations ?? [])
              ]
                .join(' ')
                .toLocaleLowerCase()
                .includes(query);
            })
    }))
    .filter((group) => group.members.length);
  const count = results.reduce((sum, group) => sum + group.members.length, 0);
  if (!actions.length)
    return (
      <StatusNotice as="p" tone="neutral">
        {copy('此版本尚未声明面向用户的操作。')}
      </StatusNotice>
    );
  if (compact && declared.length)
    return (
      <div className="plugin-capability-groups">
        {results.map((group) => (
          <Disclosure key={group.key}>
            <Disclosure.Summary>
              <span>
                <strong>{group.title}</strong>
                <small>{group.summary}</small>
              </span>
            </Disclosure.Summary>
            <ActionList actions={group.members} language={language} />
          </Disclosure>
        ))}
      </div>
    );
  return (
    <div className="plugin-capability-index">
      <div className="plugin-capability-toolbar">
        <span aria-live="polite">{copy('{{count}} 项操作', { count })}</span>
        {actions.length >= 8 && (
          <UnifiedSearchInput
            className="plugin-capability-search"
            value={search}
            onChange={setSearch}
            allowClear
            showSearchButton={false}
            aria-label={copy('搜索功能')}
            placeholder={copy('搜索功能')}
          />
        )}
      </div>
      {results.map((group) => {
        const list = <ActionList actions={group.members} language={language} />;
        if (!declared.length) return <div key={group.key}>{list}</div>;
        return (
          <section className="plugin-capability-matches" key={group.key}>
            <h3>{group.title}</h3>
            {group.summary && <p className="plugin-group-description">{group.summary}</p>}
            {list}
          </section>
        );
      })}
      {!count && (
        <StatusNotice as="p" tone="neutral" className="plugin-capability-empty">
          {copy('没有匹配的功能，请尝试其他关键词。')}
        </StatusNotice>
      )}
    </div>
  );
}
