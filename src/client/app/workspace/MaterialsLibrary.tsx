import {
  memoryKindLabel,
  memoryScopeHref,
  scopedMemorySections
} from '@keeco/plugins/builtin/memory/client/sections';
import type { MemoryScopeView } from '@keeco/contracts';
import { KnowledgeBaseDetail } from '@keeco/plugins/builtin/knowledge/client/KnowledgeBaseDetail';
import { FileTextPreview } from '../../components/advanced/resourceDocument/FileVisualPreview';
import { useHostFeature } from '../../shared/host/useHostFeature';
import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, Brain, Star } from 'lucide-react';
import { Button, UnifiedSearchInput } from '@keeco/components/basic';
import { ViewTabs } from '@keeco/components/basic/ViewTabs';
import { apiQuery } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { knowledgeApi } from '@keeco/plugins/builtin/knowledge/client/api/knowledge';
import { type KnowledgeScope } from '@keeco/shared/api/types/knowledge';
import { listPersonalHighlights } from '../../shared/api/highlights';
import { scopedMemoryApi } from '@keeco/plugins/builtin/memory/client/api/scopedMemory';
import { ArtifactIcon } from '../session/ArtifactPreview';
import { artifactKind } from '../../shared/domain/artifactPayload';
import { highlightSourcePath } from '../session/HighlightsList';
import { FileEntryArtwork, type FileList } from './FileEntries';
import { FileSystemExplorer, type FileSystemItem } from './FileSystemExplorer';
import { useFileOpen, useFileBrowserNavigation } from '../../shared/pluginUI/fileNavigation';
import { MaterialPreviewLayout } from '../../components/advanced/resourceDocument/MaterialPreviewLayout';
import { resultListing, resultPage, ResultPreview, type Result } from './WorkResultsBrowser';
import { NewDocumentButton } from '@keeco/plugins/builtin/office/client/NewDocumentButton';
import { FILE_CATALOG_CHANGED } from './fileCatalogOperations';
import { groupMaterialFiles, sessionFileKey, type MaterialFileListing } from './materialFiles';
import { MaterialsImportButton } from './MaterialsImportButton';
import { MaterialDetailHeader, MaterialsHeadingTools } from './MaterialsCatalog';

type Row = FileSystemItem & MaterialFileListing & { open: () => void };
const views = [
  { key: 'recent', label: '最近更新' },
  { key: 'favorites', label: '收藏' },
  { key: 'mine', label: '我的条目' },
  { key: 'shared', label: '与我共享' }
];
type ReadingTarget =
  | { kind: 'memory'; scope: MemoryScopeView }
  | { kind: 'knowledge'; scope: KnowledgeScope; id: string }
  | { kind: 'result'; result: Result }
  | { kind: 'favorite'; id: string };
function SourceReader({
  target,
  onBack
}: {
  target: Extract<ReadingTarget, { kind: 'memory' | 'knowledge' }>;
  onBack: () => void;
}) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['material-reading', authSubjectId(user), user?.tenantId, target],
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
    queryFn: async ({ signal }) =>
      target.kind === 'memory'
        ? {
            kind: 'memory' as const,
            document: await scopedMemoryApi.read(
              { kind: target.scope.kind, id: target.scope.id },
              { signal }
            ),
            scope: target.scope,
            title: target.scope.label
          }
        : {
            kind: 'knowledge' as const,
            base: await knowledgeApi(target.scope).get(target.id),
            scope: target.scope
          }
  });
  const memoryKind = target.kind === 'memory' ? target.scope.kind : undefined;
  const MemoryIcon = scopedMemorySections.find((item) => item.value === memoryKind)?.icon;
  return (
    <>
      {(!query.data || query.isFetching || query.isError) && (
        <Button onClick={onBack}>{interfaceCopy('返回列表')}</Button>
      )}
      {query.isFetching ? (
        <p role="status">{interfaceCopy('正在读取资料…')}</p>
      ) : query.isError ? (
        <p role="alert">
          {query.error.message}{' '}
          <Button onClick={() => void query.refetch()}>{interfaceCopy('重新检查')}</Button>
        </p>
      ) : query.data?.kind === 'knowledge' ? (
        <KnowledgeBaseDetail
          backLabel={interfaceCopy('返回列表')}
          base={query.data.base}
          scope={query.data.scope}
          canManage={false}
          browseOnly
          onBack={onBack}
        />
      ) : query.data?.kind === 'memory' ? (
        <>
          <MaterialDetailHeader
            title={query.data.title}
            backLabel={interfaceCopy('返回列表')}
            onBack={onBack}
            meta={
              <>
                {MemoryIcon && <MemoryIcon size={16} aria-hidden />}
                {memoryKindLabel(query.data.scope.kind)} ·{' '}
                {interfaceCopy(query.data.document.enabled ? '用于会话' : '已停用')}
              </>
            }
            actions={
              <Link to={memoryScopeHref(query.data.scope.kind, query.data.scope.id)}>
                {interfaceCopy('查看记忆')}
              </Link>
            }
          />
          {query.data.document.memory.text ? (
            <FileTextPreview
              kind="markdown"
              name={query.data.title}
              text={query.data.document.memory.text}
            />
          ) : (
            <p>{interfaceCopy('暂无记忆')}</p>
          )}
        </>
      ) : null}
    </>
  );
}
export function MaterialsLibrary() {
  const { user } = useAuth();
  const knowledgeAvailable = useHostFeature('knowledge');
  const owner = [authSubjectId(user), user?.tenantId];
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = views.find((v) => v.key === params.get('view'))?.key ?? 'recent';
  const term = params.get('q') ?? '';
  const setOption = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const recent = view === 'recent',
    mine = view === 'mine';
  const [selected, setSelected] = useState<ReadingTarget>();
  const openFile = useFileOpen();
  const browser = useFileBrowserNavigation();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision((n) => n + 1);
    window.addEventListener(FILE_CATALOG_CHANGED, refresh);
    return () => window.removeEventListener(FILE_CATALOG_CHANGED, refresh);
  }, []);
  const files = useInfiniteQuery({
    queryKey: ['material-file-library', ...owner, term, revision],
    enabled: recent || mine,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      apiQuery<FileList>('/api/v1/files', {
        query: { view: 'library', query: term, offset: pageParam },
        signal
      }),
    getNextPageParam: (last, pages) =>
      last.hasMore ? pages.reduce((n, p) => n + p.data.length, 0) : undefined,
    retry: false
  });
  function baseQuery(scope: KnowledgeScope, enabled: boolean) {
    return {
      queryKey: ['material-bases', ...owner, scope],
      queryFn: () => knowledgeApi(scope).list(),
      enabled: enabled && knowledgeAvailable,
      retry: false
    };
  }
  const personal = useQuery(baseQuery('self', recent || mine));
  const shared = useQuery(baseQuery('tenant', recent || view === 'shared'));
  const memories = useQuery({
    queryKey: ['material-scopes', ...owner],
    queryFn: ({ signal }) => scopedMemoryApi.scopes({ signal }),
    enabled: recent || mine,
    retry: false
  });
  const favorites = useInfiniteQuery({
    queryKey: ['material-favorites', ...owner, term],
    enabled: recent || view === 'favorites',
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      listPersonalHighlights({ cursor: pageParam, q: term, hidden: 'visible', status: 'active' }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    retry: false
  });
  const results = useInfiniteQuery({
    queryKey: ['material-deliveries', ...owner],
    enabled: recent,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => resultPage(pageParam, signal),
    getNextPageParam: (last) => last.nextCursor,
    retry: false
  });
  const rows: Row[] = [];
  if ((recent || mine) && !files.error)
    for (const entry of files.data?.pages.flatMap((p) => p.data) ?? [])
      rows.push({
        id:
          entry.kind === 'attachment'
            ? 'artifact:' + (entry.artifactId ?? entry.id)
            : entry.kind + ':' + entry.id,
        access: 'current',
        versionRef: entry.version ? 'v' + entry.version : undefined,
        name: entry.name,
        folder: entry.kind === 'folder',
        icon: <FileEntryArtwork entry={entry} />,
        source: interfaceCopy(user?.kind === 'local-owner' ? '本机' : '我的文件'),
        date: entry.updatedAt,
        open: () => {
          if (entry.kind === 'folder')
            navigate('/files?section=self&folderId=' + encodeURIComponent(entry.id));
          else void openFile?.(entry);
        }
      });
  for (const [scope, q] of [
    ['self', personal],
    ['tenant', shared]
  ] as const)
    if (q.isEnabled && !q.error)
      for (const base of q.data ?? [])
        rows.push({
          id: scope + ':' + base.id,
          name: base.name,
          source: interfaceCopy(scope === 'self' ? '个人知识库' : '团队知识库'),
          icon: <BookOpen />,
          date: base.updatedAt,
          open: () => setSelected({ kind: 'knowledge', scope, id: base.id })
        });
  if (memories.isEnabled && !memories.error)
    for (const scope of memories.data ?? [])
      if (!mine || scope.kind === 'personal')
        rows.push({
          id: 'memory:' + scope.kind + ':' + scope.id,
          name: scope.label,
          source: interfaceCopy('记忆'),
          icon: <Brain />,
          open: () => setSelected({ kind: 'memory', scope })
        });
  const stars =
    favorites.isEnabled && !favorites.error
      ? (favorites.data?.pages.flatMap((p) => p.highlights) ?? [])
      : [];
  for (const star of stars)
    rows.push({
      id:
        star.source.kind === 'artifact_version' && star.source.locator?.resourceId
          ? sessionFileKey(star.source.locator.resourceId)
          : 'favorite:' + star.id,
      versionRef: star.source.locator?.versionRef,
      access: star.source.available ? undefined : 'unavailable',
      matchedFavorite: true,
      name: star.title,
      source: interfaceCopy('收藏夹'),
      date: star.createdAt,
      icon: <Star />,
      open: () => {
        setSelected({ kind: 'favorite', id: star.id });
        void favorites.refetch();
      }
    });
  if (recent && !results.error)
    for (const result of results.data?.pages.flatMap((p) => p.results) ?? [])
      rows.push({
        ...resultListing(result),
        icon: <ArtifactIcon kind={artifactKind(result.name, result.description?.mediaType)} />,
        open: () => setSelected({ kind: 'result', result })
      });
  const entries = groupMaterialFiles(rows)
    .filter(
      (r) =>
        r.matchedFavorite ||
        r.name.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()) ||
        r.source?.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase())
    )
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.name.localeCompare(b.name))
    .map((r) => ({
      ...r,
      modified: r.date ? new Date(r.date).toLocaleDateString(interfaceLocale()) : undefined
    }));
  const sources = [
    ['我的文件', files],
    ['个人知识库', personal],
    ['共享资料', shared],
    ['收藏夹', favorites],
    ['记忆', memories],
    ['工作成果', results]
  ] as const;
  const errors = sources.filter(([, q]) => q.isEnabled && q.isError);
  const star =
    selected?.kind === 'favorite' ? stars.find((row) => row.id === selected.id) : undefined;
  const closePreview = () => setSelected(undefined);
  const loading = sources.some(([, q]) => q.isEnabled && q.isLoading);
  return (
    <div className="materials-library materials-library-all">
      <MaterialsHeadingTools>
        <UnifiedSearchInput
          type="search"
          aria-label={interfaceCopy('搜索资料')}
          placeholder={interfaceCopy('搜索资料')}
          value={term}
          onChange={(q) => {
            closePreview();
            setOption('q', q);
          }}
          allowClear
        />
        {files.data?.pages[0]?.access?.manage && (
          <>
            <MaterialsImportButton />
            <NewDocumentButton onOpen={(entry) => openFile?.(entry) ?? false} />
          </>
        )}
      </MaterialsHeadingTools>
      <MaterialPreviewLayout
        onReturn={closePreview}
        preview={
          selected?.kind === 'memory' || selected?.kind === 'knowledge' ? (
            <SourceReader target={selected} onBack={closePreview} />
          ) : selected?.kind === 'result' ? (
            <ResultPreview key={selected.result.id} row={selected.result} onBack={closePreview} />
          ) : selected?.kind === 'favorite' && (favorites.isFetching || !star) ? (
            <>
              <Button onClick={closePreview}>{interfaceCopy('返回列表')}</Button>
              <p role="status">
                {interfaceCopy(favorites.isFetching ? '正在读取收藏…' : '收藏不存在或无法访问')}
              </p>
            </>
          ) : star ? (
            <>
              <MaterialDetailHeader
                title={star.title}
                backLabel={interfaceCopy('返回列表')}
                onBack={closePreview}
              />
              {star.source.available ? (
                <>
                  <p>{star.excerpt || star.note || star.reason}</p>
                  {highlightSourcePath(star) && (
                    <Button onClick={() => navigate(highlightSourcePath(star)!)}>
                      {interfaceCopy('打开来源')}
                    </Button>
                  )}
                </>
              ) : (
                <p role="status">{interfaceCopy('来源不可用')}</p>
              )}
            </>
          ) : null
        }
      >
        <FileSystemExplorer
          browse
          leading={
            <ViewTabs
              id="material-library-views"
              mode="filters"
              label={interfaceCopy('全部资料筛选')}
              value={view}
              items={views.map((item) => ({ ...item, label: interfaceCopy(item.label) }))}
              onChange={(key) => {
                browser?.showDirectory();
                closePreview();
                setOption('view', key);
              }}
            />
          }
          label={interfaceCopy('全部资料')}
          items={entries}
          columns={['source', 'modified']}
          onOpen={(row) => {
            closePreview();
            browser?.showDirectory();
            row.open();
          }}
          loading={loading}
          onRefresh={() =>
            Promise.all(sources.filter(([, q]) => q.isEnabled).map(([, q]) => q.refetch()))
          }
          emptyText={interfaceCopy(
            view === 'shared' && !knowledgeAvailable
              ? '当前设备尚未接入团队知识库'
              : term
                ? '没有匹配的资料'
                : '暂无资料'
          )}
          footer={
            <>
              {results.isEnabled && results.data?.pages.some((p) => p.partial) && (
                <span>
                  {interfaceCopy('部分会话的成果暂不可读')}{' '}
                  <Button onClick={() => void results.refetch()}>{interfaceCopy('重试')}</Button>
                </span>
              )}
              {errors.length > 0 && (
                <span role="status">
                  {errors.map(([name]) => interfaceCopy(name)).join('、')}
                  {interfaceCopy('暂不可读')}{' '}
                  <Button onClick={() => void Promise.all(errors.map(([, q]) => q.refetch()))}>
                    {interfaceCopy('重试')}
                  </Button>
                </span>
              )}
              {[files, favorites, results].some((q) => q.isEnabled && q.hasNextPage) && (
                <Button
                  onClick={() =>
                    void Promise.all(
                      [files, favorites, results]
                        .filter((q) => q.isEnabled && q.hasNextPage)
                        .map((q) => q.fetchNextPage())
                    )
                  }
                >
                  {interfaceCopy('加载更多')}
                </Button>
              )}
            </>
          }
        />
      </MaterialPreviewLayout>
    </div>
  );
}
