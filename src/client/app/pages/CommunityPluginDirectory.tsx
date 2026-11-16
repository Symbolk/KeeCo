import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { Button, ContentState, GlobalTagList } from '@keeco/components/basic';
import { isProductTagLabel } from '@keeco/components/basic/ProductTags';
import { apiGet } from '@keeco/shared/api/client';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  capabilitySections,
  catalogCopy,
  type CatalogCategory
} from '../workspace/capabilitySections';

type CommunityPlugin = {
  id: string;
  name: string;
  summary: string;
  tags: string[];
  version: string | null;
  detailUrl: string;
};

export function CommunityPluginDirectory({
  category,
  search,
  clear
}: {
  category: CatalogCategory;
  search: string;
  clear: () => void;
}) {
  const Icon = capabilitySections.find((section) => section.key === category)!.icon;
  const locale = useInterfaceLanguage().startsWith('en') ? 'en' : 'zh-CN';
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['community-plugin-directory', authSubjectId(user), user?.tenantId, locale, category],
    queryFn: ({ signal }) =>
      apiGet<{ configured: boolean; plugins: CommunityPlugin[] }>(
        '/api/v1/plugins/markets/community',
        { signal, query: { locale, category } }
      ),
    retry: false
  });
  if (query.isError)
    return (
      <ContentState
        tone="error"
        title={copy('无法读取社区目录')}
        actions={<Button onClick={() => void query.refetch()}>{copy('重试')}</Button>}
      />
    );
  if (!query.data) return <ContentState busy title={copy('正在读取目录')} />;
  if (!query.data.configured) return <ContentState title={copy('尚未配置灵玑社区来源')} />;
  const term = search.trim().toLocaleLowerCase();
  const rows = query.data.plugins.filter((p) =>
    [p.name, p.summary, ...p.tags].join(' ').toLocaleLowerCase().includes(term)
  );
  if (!rows.length)
    return (
      <ContentState
        title={copy(
          term
            ? category === 'plugins'
              ? '没有匹配的插件'
              : '没有匹配的结果'
            : '此分类暂无可用内容'
        )}
        actions={term ? <Button onClick={clear}>{copy('清除筛选')}</Button> : undefined}
      />
    );
  // The public Plugin Hub does not declare KeeCo host identities or session-command components.
  return (
    <div className="application-catalog-groups" aria-label={copy('灵玑社区')}>
      <section className="application-catalog-group">
        <h2>{copy(catalogCopy[category].name)}</h2>
        <ul className="application-list">
          {rows.map((p) => {
            const tags = p.tags.filter((t) => !isProductTagLabel(t));
            return (
              <li key={p.id} className="application-row">
                <a
                  className="application-row-main"
                  href={p.detailUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span className="application-row-mark">
                    <Icon size={32} aria-hidden />
                  </span>
                  <span className="application-row-copy">
                    <span className="application-row-title">
                      <strong>{p.name}</strong>
                      <ExternalLink size={14} aria-label={copy('在社区查看')} />
                    </span>
                    {p.summary && <span className="plugin-card-summary">{p.summary}</span>}
                    {tags.length > 0 && (
                      <span className="plugin-card-tags">
                        <GlobalTagList labels={tags.slice(0, 2)} size="small" />
                      </span>
                    )}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </section>
      <p className="plugin-directory-count">
        {copy(category === 'plugins' ? '共 {{count}} 个插件' : '共 {{count}} 项', {
          count: rows.length
        })}
      </p>
    </div>
  );
}
