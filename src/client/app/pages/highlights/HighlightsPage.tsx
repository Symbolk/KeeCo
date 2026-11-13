import { ArrowLeft } from 'lucide-react';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';

import type { HighlightView } from '@keeco/contracts';
import { Button, UnifiedSearchInput } from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { MaterialPreviewLayout } from '../../../components/advanced/resourceDocument/MaterialPreviewLayout';
import { MaterialsHeadingTools } from '../../workspace/MaterialsCatalog';
import { FileSystemExplorer } from '../../workspace/FileSystemExplorer';
import { formatMaterialTime } from '../../workspace/PersonalFilesBrowser';
import { dismissHighlight, listPersonalHighlights } from '../../../shared/api/highlights';
import { highlightSourcePath } from '../../session/HighlightsList';
import { HIGHLIGHTS_CHANGED_EVENT, highlightTypeLabels } from '../../session/highlightsShared';

function flagLabel(view: HighlightView): string {
  if (view.actor.isMe) return interfaceCopy('我标记的');
  if (view.actor.kind === 'system') return interfaceCopy('系统发现');
  return view.actor.name || interfaceCopy('我标记的');
}
function sourceLabel(view: HighlightView): string {
  if (view.source.label) return view.source.label;
  if (!view.source.available) return interfaceCopy('来源不可用');
  if (view.source.kind === 'memory_record') return interfaceCopy('记忆');
  return interfaceCopy('会话');
}

export default function HighlightsPage() {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const changed = () => void queryClient.invalidateQueries({ queryKey: ['highlights'] });
    window.addEventListener(HIGHLIGHTS_CHANGED_EVENT, changed);
    return () => window.removeEventListener(HIGHLIGHTS_CHANGED_EVENT, changed);
  }, [queryClient]);
  const list = useInfiniteQuery({
    queryKey: ['highlights', { kind: 'personal' }, term],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      listPersonalHighlights({
        q: term || undefined,
        hidden: 'visible',
        status: 'active',
        cursor: pageParam ?? undefined,
        limit: 30
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false
  });
  const rows = list.data?.pages.flatMap((page) => page.highlights) ?? [];
  const active = rows.find((view) => view.id === selectedId);
  async function unfavorite(id: string) {
    setBusy(true);
    setActionError('');
    try {
      await dismissHighlight(id);
      setSelectedId(undefined);
      await list.refetch();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : interfaceCopy('操作失败，请重试'));
    } finally {
      setBusy(false);
    }
  }
  const items = rows.map((view) => ({
    id: view.id,
    name: view.title,
    icon: <spectrumIcons.favorite size={24} />,
    meta: [sourceLabel(view), formatMaterialTime(view.updatedAt), flagLabel(view)]
      .filter(Boolean)
      .join(' · '),
    type: interfaceCopy(highlightTypeLabels[view.type] ?? '引用'),
    source: sourceLabel(view),
    modified: formatMaterialTime(view.updatedAt),
    cells: { flag: flagLabel(view) }
  }));
  return (
    <div className="materials-library">
      <MaterialsHeadingTools>
        <UnifiedSearchInput
          aria-label={interfaceCopy('搜索收藏夹')}
          placeholder={interfaceCopy('搜索收藏夹')}
          value={search}
          onChange={setSearch}
          allowClear
        />
      </MaterialsHeadingTools>
      <MaterialPreviewLayout
        onReturn={() => setSelectedId(undefined)}
        preview={
          active && (
            <>
              <Button
                type="text"
                icon={<ArrowLeft size={16} />}
                onClick={() => setSelectedId(undefined)}
              >
                {interfaceCopy('返回收藏夹')}
              </Button>
              <div className="materials-detail-header">
                <spectrumIcons.favorite size={48} />
                <div className="materials-detail-heading">
                  <h2>{active.title}</h2>
                  <div className="materials-detail-meta">
                    <span>{sourceLabel(active)}</span>
                    <span>{formatMaterialTime(active.updatedAt)}</span>
                  </div>
                </div>
              </div>
              <div className="materials-detail-body">
                {active.source.available ? (
                  <>
                    {active.excerpt && <p>{active.excerpt}</p>}
                    {active.note && active.note !== active.excerpt && (
                      <p className="materials-detail-note">{active.note}</p>
                    )}
                    {!active.excerpt && !active.note && active.reason && <p>{active.reason}</p>}
                  </>
                ) : (
                  <p role="status">{interfaceCopy('原内容已无法打开')}</p>
                )}
              </div>
              <div className="materials-detail-actions">
                {active.source.available && highlightSourcePath(active) && (
                  <Button type="primary" onClick={() => navigate(highlightSourcePath(active)!)}>
                    {interfaceCopy('打开来源')}
                  </Button>
                )}
                {active.canDismiss && (
                  <Button type="text" loading={busy} onClick={() => void unfavorite(active.id)}>
                    {interfaceCopy('取消收藏')}
                  </Button>
                )}
              </div>
              {actionError && (
                <p role="alert" className="materials-detail-note">
                  {actionError}{' '}
                  <Button onClick={() => void unfavorite(active.id)}>
                    {interfaceCopy('重试')}
                  </Button>
                </p>
              )}
            </>
          )
        }
      >
        <div className="materials-listing">
          <FileSystemExplorer
            browse
            chrome={false}
            label={interfaceCopy('收藏夹')}
            items={items}
            columns={['source', 'modified', 'flag']}
            columnLabels={{
              modified: interfaceCopy('最近更新'),
              flag: interfaceCopy('标记')
            }}
            onOpen={(item) => setSelectedId(item.id)}
            loading={list.isLoading}
            error={list.error instanceof Error ? list.error.message : undefined}
            emptyText={interfaceCopy(search ? '没有匹配的收藏' : '暂无收藏')}
            footer={
              list.error ? (
                <Button onClick={() => void list.refetch()}>{interfaceCopy('重试')}</Button>
              ) : list.hasNextPage ? (
                <Button loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                  {interfaceCopy('加载更多')}
                </Button>
              ) : undefined
            }
          />
        </div>
      </MaterialPreviewLayout>
    </div>
  );
}
