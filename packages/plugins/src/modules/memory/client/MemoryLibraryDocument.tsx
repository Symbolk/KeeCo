import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ResourceDocument } from '@keeco/components/advanced/resourceDocument/ResourceDocument';
import { Button, ContentState } from '@keeco/components/basic';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { apiCommand } from '@keeco/shared/api/client';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import type { Components } from 'react-markdown';
import type { LibraryContent } from '../library-content';
import type { LibraryAccess } from '../public';

type DocumentPage = Extract<LibraryContent, { view: 'document' }>;
type DocumentPassages = Extract<LibraryContent, { view: 'passages' }>;
const markdownExtension = /\.(?:md|markdown|mdown)$/i;

const privateImages: Components = {
  img: ({ alt }) => <span>{alt || copy('文档图片')}</span>
};

function DocumentText({
  name,
  text,
  preview = false
}: {
  name: string;
  text: string;
  preview?: boolean;
}) {
  return markdownExtension.test(name) ? (
    <ResourceDocument
      markdown={text}
      documentTitle={name.replace(markdownExtension, '')}
      components={privateImages}
      showContents={!preview}
    />
  ) : (
    <div className="library-document-text">{text}</div>
  );
}

export function MemoryLibraryDocument({
  installationId,
  identity,
  source,
  name,
  access
}: {
  installationId: string;
  identity: string;
  source: string;
  name: string;
  access: LibraryAccess;
}) {
  const client = useQueryClient();
  const endpoint = `/api/v1/standard-plugins/mcp-registrations/${encodeURIComponent(installationId)}/library-content`;
  const queryKey = ['linkeemem-content', identity, installationId, 'document', source];
  const document = useInfiniteQuery({
    queryKey,
    queryFn: ({ signal, pageParam }) =>
      apiCommand<DocumentPage>(
        endpoint,
        { view: 'document', source, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal }
      ),
    enabled: access.readDocuments === true,
    initialPageParam: null as DocumentPage['next'],
    getNextPageParam: (page) => page.next,
    refetchOnWindowFocus: true,
    retry: false,
    gcTime: 0
  });
  const problem = document.error instanceof ApiError ? apiProblemCode(document.error) : undefined;
  const previewEnabled =
    access.searchDocuments !== false &&
    (!access.readDocuments || problem === 'document_source_unavailable');
  const preview = useQuery({
    queryKey: ['linkeemem-content', identity, installationId, 'document-preview', source],
    queryFn: ({ signal }) =>
      apiCommand<DocumentPassages>(
        endpoint,
        {
          view: 'passages',
          source,
          query: (name.replace(/\.[^.]+$/, '').trim() || name).slice(0, 512)
        },
        { signal }
      ),
    enabled: previewEnabled,
    retry: false,
    gcTime: 0
  });

  if (previewEnabled) {
    const code = preview.error instanceof ApiError ? apiProblemCode(preview.error) : undefined;
    if (preview.isPending) return <ContentState busy title={copy('正在读取索引片段…')} />;
    if (code === 'document_source_unavailable' || preview.data?.results.length === 0)
      return (
        <StatusNotice tone="neutral" role="status">
          {copy('暂无可预览的索引片段')}
        </StatusNotice>
      );
    if (preview.isError)
      return (
        <StatusNotice
          tone="error"
          actions={
            <Button variant="outlined" onClick={() => void preview.refetch()}>
              {copy('重试')}
            </Button>
          }
        >
          {copy(
            code === 'library_index_rebuild_required'
              ? '记忆库索引需要在 LinkeeMem 中重建'
              : '无法读取索引片段'
          )}
        </StatusNotice>
      );
    return (
      <section className="library-document-reading" aria-busy={preview.isFetching}>
        <h3 className="library-document-label">{copy('索引片段')}</h3>
        <ul className="library-document-fragments">
          {preview.data.results.map((fragment) => (
            <li key={fragment.id}>
              <DocumentText name={name} text={fragment.text} preview />
            </li>
          ))}
        </ul>
      </section>
    );
  }
  if (!access.readDocuments)
    return (
      <StatusNotice tone="neutral" role="status">
        {copy('此内容当前不可访问')}
      </StatusNotice>
    );
  if (document.isPending) return <ContentState busy title={copy('正在读取内容…')} />;
  if (document.isError)
    return (
      <StatusNotice
        tone="error"
        actions={
          <Button variant="outlined" onClick={() => void client.resetQueries({ queryKey })}>
            {copy('重新读取')}
          </Button>
        }
      >
        {copy(
          problem === 'document_changed'
            ? '阅读期间文档已更新'
            : problem === 'document_source_unavailable'
              ? '无法确认这份文档的文件来源'
              : '无法读取文档正文'
        )}
      </StatusNotice>
    );

  const content = document.data.pages.map((page) => page.text).join('');
  return (
    <div className="library-document-reading" aria-busy={document.isFetching}>
      {content ? (
        <DocumentText name={name} text={content} />
      ) : (
        <StatusNotice tone="neutral" role="status">
          {copy('无正文')}
        </StatusNotice>
      )}
      {document.hasNextPage && (
        <Button
          variant="outlined"
          loading={document.isFetchingNextPage}
          disabled={document.isFetching && !document.isFetchingNextPage}
          onClick={() => void document.fetchNextPage({ cancelRefetch: false })}
        >
          {copy('继续阅读')}
        </Button>
      )}
    </div>
  );
}
