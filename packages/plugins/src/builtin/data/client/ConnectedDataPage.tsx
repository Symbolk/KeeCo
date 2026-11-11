import { useFileReadOnlyPresentation } from '@keeco/shared/hooks/useFileReadOnlyPresentation';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useDeferredValue, useState } from 'react';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button, Modal, ProductStatus, UnifiedSearchInput } from '@keeco/components/basic';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api';
import { queryErrorPresentation } from '@keeco/components/basic/QueryState';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';

interface Source {
  id: string;
  name: string;
  source: string;
  sessionIds: string[];
  status: 'ready' | 'partial';
  reason?: string;
}
interface Sources {
  items: Source[];
  nextCursor?: string;
}
const sourceNames: Record<string, string> = {
  artifact: '会话附件',
  document: '文档',
  'project-file': '项目文件',
  external: '外部资料'
};

export default function ConnectedDataPage() {
  useInterfaceLanguage();
  const { user } = useAuth();
  const readOnly = useFileReadOnlyPresentation();
  const [search, setSearch] = useState('');
  const filter = useDeferredValue(search);
  const [selected, setSelected] = useState<Source>();
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState('');
  const query = useInfiniteQuery({
    queryKey: ['connected-data', authSubjectId(user), user?.tenantId, filter],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiGet<Sources>('/api/v1/data/sources', {
        query: { search: filter, ...(pageParam ? { after: pageParam } : {}) }
      }),
    getNextPageParam: (page) => page.nextCursor,
    enabled: !!user,
    retry: false
  });
  const remove = useMutation({
    mutationFn: (generationId: string) =>
      apiCommand('/api/v1/data/sources/remove', { generationId }),
    onSuccess: async () => {
      setSelected(undefined);
      setConfirming(false);
      setNotice('已移除，原始文件与既有结果引用保留。');
      await query.refetch();
    }
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const unavailable = [404, 501].includes((query.error as { status?: number } | null)?.status ?? 0);
  return (
    <section className="connected-data-page" aria-label={interfaceCopy('已接入资料')}>
      <UnifiedSearchInput
        allowClear
        aria-label={interfaceCopy('搜索已接入资料')}
        placeholder={interfaceCopy('搜索资料名称')}
        value={search}
        onChange={(e) => setSearch(e)}
      />
      {notice && <p role="status">{interfaceCopy(notice)}</p>}
      {query.isPending && <ProductStatus domain="load" value="loading" layout="section" />}
      {query.isError && (
        <ProductStatus
          domain="load"
          value="failed"
          layout="section"
          description={
            unavailable
              ? interfaceCopy('此宿主尚未接通已接入资料管理。')
              : query.error instanceof ApiError
                ? queryErrorPresentation(query.error).description
                : interfaceCopy('资料读取失败，请重试。')
          }
          actions={
            <Button type="text" onClick={() => void query.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          }
        />
      )}
      <ul className="connected-data-list">
        {items.map((source) => (
          <li key={source.id}>
            <Button
              className="connected-data-row"
              onClick={() => {
                setSelected(source);
                setConfirming(false);
                remove.reset();
              }}
            >
              <strong>{source.name}</strong>
              <ProductStatus domain="data" value={source.status} />
              <small>{interfaceCopy(sourceNames[source.source] ?? '外部资料')}</small>
              {source.reason && <small>{interfaceCopy(source.reason)}</small>}
            </Button>
          </li>
        ))}
      </ul>
      {!query.isPending && !query.isError && !items.length && (
        <ProductStatus
          domain="load"
          value="empty"
          layout="section"
          title={interfaceCopy(filter ? '没有匹配的资料' : '没有已接入资料')}
        />
      )}
      {query.hasNextPage && (
        <Button
          type="text"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {interfaceCopy('加载更多')}
        </Button>
      )}
      <Modal
        title={selected?.name}
        open={!!selected}
        overlaySize="standard"
        onCancel={() => {
          if (!remove.isPending) setSelected(undefined);
        }}
        footer={null}
      >
        {selected && (
          <>
            <p>
              {interfaceCopy(sourceNames[selected.source] ?? '外部资料')} ·{' '}
              <ProductStatus domain="data" value={selected.status} />
            </p>
            {selected.reason && <p>{interfaceCopy(selected.reason)}</p>}
            {selected.sessionIds.length > 0 && (
              <ul>
                {selected.sessionIds.map((id, index) => (
                  <li key={id}>
                    <Link to={`/session/${encodeURIComponent(id)}`}>
                      {interfaceCopy('来源会话')} {index + 1}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {!readOnly &&
              (confirming ? (
                <>
                  <p>
                    {interfaceCopy(
                      '将从此账号的资料检索中移除，所有会话都不再自动使用它。原始文件和已发布结果的引用保留。'
                    )}
                  </p>
                  <Button
                    type="text"
                    disabled={remove.isPending}
                    onClick={() => setConfirming(false)}
                  >
                    {interfaceCopy('取消')}
                  </Button>
                  <Button
                    type="primary"
                    danger
                    loading={remove.isPending}
                    onClick={() => remove.mutate(selected.id)}
                  >
                    {interfaceCopy('确认移除')}
                  </Button>
                </>
              ) : (
                <Button type="text" danger onClick={() => setConfirming(true)}>
                  {interfaceCopy('移除资料')}
                </Button>
              ))}
            {remove.isError && (
              <p role="alert">{interfaceCopy('移除未能确认，请刷新列表后核对。')}</p>
            )}
          </>
        )}
      </Modal>
    </section>
  );
}
