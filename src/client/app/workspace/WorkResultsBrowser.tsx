import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { SessionResourceLink } from '@keeco/contracts';
import { Button, UnifiedSearchInput } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { apiGet } from '@keeco/shared/api/client';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ArtifactIcon, ArtifactPreview } from '../session/ArtifactPreview';
import { artifactKind, formatByteSize } from '../../shared/domain/artifactPayload';
import {
  describeSessionResource,
  listSessions,
  type SessionResourceDescription
} from '../session/sessionApi';
import { MaterialPreviewLayout } from '../../components/advanced/resourceDocument/MaterialPreviewLayout';
import { MaterialDetailHeader, MaterialsCatalog } from './MaterialsCatalog';
import { compareRevisions, groupMaterialFiles, sessionFileKey } from './materialFiles';
import { FileSystemExplorer } from './FileSystemExplorer';
import { fileTypeName, formatMaterialTime } from './PersonalFilesBrowser';

export type Result = Pick<
  SessionResourceLink,
  'resourceId' | 'versionRef' | 'sessionId' | 'linkedAt'
> & {
  id: string;
  source: string;
  name: string;
  description?: SessionResourceDescription;
};

export async function resultPage(cursor: string | undefined, signal: AbortSignal) {
  const page = await listSessions({ limit: 8, cursor });
  const groups = await Promise.allSettled(
    page.sessions.map(async (session) => {
      const { links } = await apiGet<{ links: SessionResourceLink[] }>(
        '/api/v1/sessions/' + encodeURIComponent(session.id) + '/resource-links',
        { query: { relation: 'artifact_delivery', activeOnly: 'true' }, signal }
      );
      const byFile = new Map<string, SessionResourceLink[]>();
      for (const link of links) {
        const key = sessionFileKey(link.resourceId);
        const versions = byFile.get(key);
        if (versions) versions.push(link);
        else byFile.set(key, [link]);
      }
      const rows: Result[] = [];
      for (const [id, versions] of byFile) {
        versions.sort((a, b) => compareRevisions(a, b) || b.linkedAt.localeCompare(a.linkedAt));
        let link = versions[0]!;
        let description: SessionResourceDescription | undefined;
        const tried = new Set<string>();
        for (const candidate of versions) {
          const reference = JSON.stringify([candidate.resourceId, candidate.versionRef]);
          if (tried.has(reference)) continue;
          tried.add(reference);
          signal.throwIfAborted();
          try {
            description = await describeSessionResource(
              session.id,
              candidate.resourceId,
              candidate.versionRef
            );
            link = candidate;
            break;
          } catch (error) {
            if (!(
              error &&
              typeof error === 'object' &&
              'status' in error &&
              [403, 404].includes(Number(error.status))
            ))
              throw error;
          }
        }
        rows.push({
          ...link,
          id,
          source: session.title,
          name: description?.name || interfaceCopy(description ? '未命名成果' : '不可读取的成果'),
          description
        });
      }
      return rows;
    })
  );
  signal.throwIfAborted();
  const results = groups.flatMap((group) => (group.status === 'fulfilled' ? group.value : []));
  return {
    results,
    partial: groups.some((group) => group.status === 'rejected'),
    nextCursor: page.nextCursor
  };
}

export function resultListing(result: Result) {
  return {
    ...result,
    date: result.linkedAt,
    access: result.description ? undefined : ('unavailable' as const)
  };
}

export function ResultPreview({ row, onBack }: { row: Result; onBack: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const { user } = useAuth();
  const result = useQuery({
    queryKey: [
      'result-preview',
      authSubjectId(user),
      user?.tenantId,
      row.sessionId,
      row.resourceId,
      row.versionRef
    ],
    queryFn: () => describeSessionResource(row.sessionId, row.resourceId, row.versionRef),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: 'always'
  });
  const failed = !result.isFetching && (result.error || !result.data);
  return (
    <>
      <MaterialDetailHeader
        title={result.data?.name || row.name}
        backLabel={interfaceCopy('返回工作成果')}
        onBack={onBack}
        meta={row.source}
        actions={
          result.data && (
            <Button
              onClick={() => {
                setAttempt((n) => n + 1);
                void result.refetch();
              }}
            >
              {interfaceCopy('重新加载预览')}
            </Button>
          )
        }
      />
      {result.isFetching ? (
        <p role="status">{interfaceCopy('正在读取文件…')}</p>
      ) : failed ? (
        <p role="alert">
          {result.error?.message || interfaceCopy('无法读取工作成果')}{' '}
          <Button onClick={() => void result.refetch()}>{interfaceCopy('重新检查')}</Button>
        </p>
      ) : (
        result.data && (
          <ArtifactPreview
            key={attempt}
            sessionId={row.sessionId}
            resourceId={row.resourceId}
            versionRef={row.versionRef}
            description={result.data}
            mode="preview"
            onClose={onBack}
          />
        )
      )}
    </>
  );
}

export function WorkResultsBrowser({ expanded }: { expanded: boolean }) {
  const { user } = useAuth();
  const [selected, setSelected] = useState<string>();
  // The files page binds its search to the URL so the materials navigation
  // input drives this list; embedded panels keep a local term (issue #93).
  const [searchParams, setSearchParams] = useSearchParams();
  const [panelSearch, setPanelSearch] = useState('');
  const search = expanded ? (searchParams.get('q') ?? '') : panelSearch;
  const setSearch = (value: string) => {
    if (!expanded) {
      setPanelSearch(value);
      return;
    }
    const next = new URLSearchParams(searchParams);
    if (value) next.set('q', value);
    else next.delete('q');
    setSearchParams(next, { replace: true });
  };
  const query = useInfiniteQuery({
    queryKey: ['material-deliveries', authSubjectId(user), user?.tenantId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => resultPage(pageParam, signal),
    getNextPageParam: (page) => page.nextCursor,
    retry: false
  });
  const rows = groupMaterialFiles(
    (query.error ? [] : (query.data?.pages.flatMap((p) => p.results) ?? [])).map(resultListing)
  );
  const active = rows.find((r) => r.id === selected);
  const items = rows
    .filter((r) =>
      (r.name + ' ' + r.source).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    )
    .sort((a, b) => b.linkedAt.localeCompare(a.linkedAt))
    .map((r) => ({
      id: r.id,
      name: r.name,
      icon: <ArtifactIcon kind={artifactKind(r.name, r.description?.mediaType)} />,
      meta: [
        r.source,
        formatMaterialTime(r.linkedAt),
        r.description ? formatByteSize(r.description.contentLength) : ''
      ]
        .filter(Boolean)
        .join(' · '),
      source: r.source,
      type: interfaceCopy(fileTypeName(r.name, 'document')),
      modified: formatMaterialTime(r.linkedAt),
      size: r.description ? formatByteSize(r.description.contentLength) : '—'
    }));
  const searchField = (
    <UnifiedSearchInput
      aria-label={interfaceCopy('搜索工作成果')}
      placeholder={interfaceCopy('搜索工作成果')}
      value={search}
      onChange={setSearch}
      allowClear
    />
  );
  const footer =
    query.data?.pages.some((page) => page.partial) || query.hasNextPage ? (
      <>
        {query.data?.pages.some((page) => page.partial) && (
          <span role="status">
            {interfaceCopy('部分成果暂时无法打开')}{' '}
            <Button onClick={() => void query.refetch()}>{interfaceCopy('重试')}</Button>
          </span>
        )}
        {query.hasNextPage && (
          <Button loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {interfaceCopy('加载更多')}
          </Button>
        )}
      </>
    ) : undefined;
  const browser = (
    <MaterialPreviewLayout
      onReturn={() => setSelected(undefined)}
      preview={
        active && (
          <ResultPreview key={active.id} row={active} onBack={() => setSelected(undefined)} />
        )
      }
    >
      {expanded ? (
        <div className="materials-listing">
          <FileSystemExplorer
            browse
            chrome={false}
            label={interfaceCopy('工作成果')}
            items={items}
            columns={['source', 'modified', 'size']}
            columnLabels={{ modified: interfaceCopy('最近更新') }}
            onOpen={(item) => setSelected(item.id)}
            loading={query.isPending}
            error={query.error?.message}
            emptyText={interfaceCopy(search ? '没有匹配的工作成果' : '暂无工作成果')}
            footer={
              query.error ? (
                <Button onClick={() => void query.refetch()}>{interfaceCopy('重试')}</Button>
              ) : (
                footer
              )
            }
          />
        </div>
      ) : (
        <MaterialsCatalog
          label={interfaceCopy('工作成果')}
          items={items}
          onOpen={(item) => setSelected(item.id)}
          loading={query.isPending}
          error={query.error?.message}
          onRetry={() => void query.refetch()}
          emptyText={interfaceCopy(search ? '没有匹配的工作成果' : '暂无工作成果')}
          footer={footer}
        />
      )}
    </MaterialPreviewLayout>
  );
  if (!expanded) {
    return (
      <div className="materials-panel">
        {searchField}
        {browser}
      </div>
    );
  }
  return (
    <div className="materials-library">
      {/* The materials navigation hosts the search input (issue #93). */}
      {browser}
    </div>
  );
}
