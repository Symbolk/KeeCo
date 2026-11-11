import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { SessionResourceLink } from '@keeco/contracts';
import { Button, UnifiedSearchInput } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { apiGet } from '@keeco/shared/api/client';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ArtifactIcon, ArtifactPreview } from '../session/ArtifactPreview';
import {
  artifactKind,
  formatByteSize,
  isOlderArtifactVersion
} from '../../shared/domain/artifactPayload';
import {
  describeSessionResource,
  listSessions,
  type SessionResourceDescription
} from '../session/sessionApi';
import { FileSystemExplorer } from './FileSystemExplorer';
import { MaterialPreviewLayout } from '../../components/advanced/resourceDocument/MaterialPreviewLayout';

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
      const latest = new Map<string, SessionResourceLink>();
      for (const link of links) {
        if (!isOlderArtifactVersion(link.versionRef, latest.get(link.resourceId)?.versionRef))
          latest.set(link.resourceId, link);
      }
      const rows: Result[] = [];
      for (const link of latest.values()) {
        signal.throwIfAborted();
        let description: SessionResourceDescription | undefined;
        try {
          description = await describeSessionResource(session.id, link.resourceId, link.versionRef);
        } catch (error) {
          if (!(
            error &&
            typeof error === 'object' &&
            'status' in error &&
            [403, 404].includes(Number(error.status))
          ))
            throw error;
        }
        rows.push({
          ...link,
          id: link.linkId,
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
  return (
    <>
      <header>
        <Button onClick={onBack}>{interfaceCopy('返回工作成果')}</Button>
        <span>{row.source}</span>
      </header>
      {result.isFetching ? (
        <p role="status">{interfaceCopy('正在读取文件…')}</p>
      ) : result.error || !result.data ? (
        <p role="alert">
          {result.error?.message || interfaceCopy('无法读取工作成果')}{' '}
          <Button onClick={() => void result.refetch()}>{interfaceCopy('重新检查')}</Button>
        </p>
      ) : (
        <>
          <h2>{result.data.name}</h2>
          <ArtifactPreview
            key={attempt}
            sessionId={row.sessionId}
            resourceId={row.resourceId}
            versionRef={row.versionRef}
            description={result.data}
            mode="preview"
            onClose={onBack}
          />
          <Button
            onClick={() => {
              setAttempt((n) => n + 1);
              void result.refetch();
            }}
          >
            {interfaceCopy('重新加载预览')}
          </Button>
        </>
      )}
    </>
  );
}

export function WorkResultsBrowser({ expanded }: { expanded: boolean }) {
  const { user } = useAuth();
  const [selected, setSelected] = useState<string>();
  const [search, setSearch] = useState('');
  const query = useInfiniteQuery({
    queryKey: ['material-deliveries', authSubjectId(user), user?.tenantId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => resultPage(pageParam, signal),
    getNextPageParam: (page) => page.nextCursor,
    retry: false
  });
  const rows = query.error ? [] : (query.data?.pages.flatMap((p) => p.results) ?? []);
  const active = rows.find((r) => r.id === selected);
  const items = rows
    .filter((r) =>
      (r.name + ' ' + r.source).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    )
    .sort((a, b) => b.linkedAt.localeCompare(a.linkedAt))
    .map((r) => ({
      ...r,
      icon: <ArtifactIcon kind={artifactKind(r.name, r.description?.mediaType)} />,
      modified: new Date(r.linkedAt).toLocaleDateString(),
      size: r.description ? formatByteSize(r.description.contentLength) : undefined
    }));
  return (
    <MaterialPreviewLayout
      onReturn={() => setSelected(undefined)}
      preview={
        active && (
          <ResultPreview key={active.id} row={active} onBack={() => setSelected(undefined)} />
        )
      }
    >
      <FileSystemExplorer
        browse
        compact={!expanded}
        label={interfaceCopy('工作成果')}
        items={items}
        onOpen={(r) => setSelected(r.id)}
        loading={query.isPending}
        error={query.error?.message}
        onRefresh={() => query.refetch()}
        toolbar={
          <UnifiedSearchInput
            aria-label={interfaceCopy('搜索工作成果')}
            placeholder={interfaceCopy('搜索工作成果')}
            value={search}
            onChange={setSearch}
            allowClear
          />
        }
        emptyText={interfaceCopy(search ? '没有匹配的工作成果' : '当前会话范围内暂无交付成果')}
        footer={
          <>
            {query.data?.pages.some((page) => page.partial) && (
              <span role="status">
                {interfaceCopy('部分会话的成果暂不可读')}{' '}
                <Button onClick={() => void query.refetch()}>{interfaceCopy('重试')}</Button>
              </span>
            )}
            {query.hasNextPage && (
              <Button loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                {interfaceCopy('加载更多会话的成果')}
              </Button>
            )}
          </>
        }
      />
    </MaterialPreviewLayout>
  );
}
