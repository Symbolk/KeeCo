import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  RepositoryPullFile,
  RepositoryPullFiles,
  RepositoryPullView,
  RepositoryReviewReference
} from '@keeco/contracts';
import { apiGet } from '@keeco/shared/api';
import { Button } from '@keeco/components/basic/Controls';
import { FileNavigationRail } from '@keeco/components/advanced/fileExplorer/FileNavigationRail';
import {
  FileNavigator,
  type ExplorerEntry
} from '@keeco/components/advanced/fileExplorer/FileNavigator';
import { ProjectDiffViewer } from './ProjectDiffViewer';
import { repositoryReviewTab } from './repositoryReviewTab';
import './RepositoryReviewWorkspace.css';

export const pullStateLabel = (pull: RepositoryPullView) =>
  pull.state === 'merged'
    ? '已合并'
    : pull.state === 'closed'
      ? '已关闭'
      : pull.draft
        ? '草稿'
        : '待合并';
export function RepositoryReviewWorkspace({ reference }: { reference: RepositoryReviewReference }) {
  const [refresh, setRefresh] = useState(0);
  const query = useQuery({
    queryKey: ['repository-pull', reference],
    retry: false,
    staleTime: 0,
    refetchOnMount: 'always',
    queryFn: ({ signal }) =>
      apiGet<{ pull: RepositoryPullView }>('/api/v1/repositories/pull', {
        query: reference,
        signal
      })
  });
  const reload = () => {
    // A fast detail response can be batched without ever unmounting the file view.
    // Every explicit refresh starts a fresh traversal, even at the same commits.
    setRefresh((value) => value + 1);
    void query.refetch();
  };
  if (query.isError)
    return (
      <section className="repository-review-message" role="alert">
        {query.error.message}
        <Button onClick={reload}>重新读取合并请求</Button>
      </section>
    );
  if (!query.data || query.isFetching)
    return (
      <p role="status" className="repository-review-message">
        正在读取合并请求…
      </p>
    );
  const pull = query.data.pull;
  return (
    <section className="repository-review" aria-label="合并请求审阅">
      <header className="repository-review-heading">
        <div>
          <span>
            {reference.owner}/{reference.repo} · #{pull.number} · {pullStateLabel(pull)}
          </span>
          <h3>{pull.title}</h3>
        </div>
        <div className="repository-review-actions">
          <Button onClick={reload}>刷新审阅</Button>
          <a href={pull.webUrl} target="_blank" rel="noreferrer">
            在仓库中打开
          </a>
        </div>
        <p>
          {pull.head.ref || '源分支不可用'} <code>{pull.head.sha?.slice(0, 8)}</code> →{' '}
          {pull.base.ref || '目标分支不可用'} <code>{pull.base.sha?.slice(0, 8)}</code>
        </p>
        {pull.body && (
          <details>
            <summary>说明 · {pull.author || '未知作者'}</summary>
            <p className="repository-review-body">{pull.body}</p>
            {pull.bodyTruncated && <p>说明较长，完整内容请在仓库中查看。</p>}
          </details>
        )}
      </header>
      {pull.head.sha && pull.base.sha ? (
        <ReviewFiles
          key={`${repositoryReviewTab(reference).key}:${pull.head.sha}:${pull.base.sha}:${refresh}`}
          reference={reference}
          head={pull.head.sha}
          base={pull.base.sha}
          reload={reload}
        />
      ) : (
        <p className="repository-review-message" role="status">
          源或目标提交不可用，无法核对文件差异。请在仓库中检查分支状态。
        </p>
      )}
    </section>
  );
}
interface Entry extends ExplorerEntry {
  path: string;
}
const badge: Record<RepositoryPullFile['status'], string> = {
  added: 'A',
  modified: 'M',
  removed: 'D',
  renamed: 'R',
  copied: 'C',
  changed: '•'
};
const statusLabel: Record<RepositoryPullFile['status'], string> = {
  added: '新增',
  modified: '修改',
  removed: '删除',
  renamed: '重命名',
  copied: '复制',
  changed: '变更'
};
function ReviewFiles({
  reference,
  head,
  base,
  reload
}: {
  reference: RepositoryReviewReference;
  head: string;
  base: string;
  reload(): void;
}) {
  const [page, setPage] = useState(1);
  const [files, setFiles] = useState<RepositoryPullFile[]>([]);
  const [path, setPath] = useState<string>();
  const query = useQuery({
    queryKey: ['repository-pull-files', reference, head, base, page],
    retry: false,
    staleTime: 0,
    refetchOnMount: 'always',
    queryFn: ({ signal }) =>
      apiGet<RepositoryPullFiles>('/api/v1/repositories/pull-files', {
        query: { ...reference, head, base, page, perPage: 50 },
        signal
      })
  });
  useEffect(() => {
    if (!query.data || query.isFetching || query.isError) return;
    setFiles((current) => [
      ...new Map([...current, ...query.data.files].map((file) => [file.path, file])).values()
    ]);
  }, [query.data, query.isFetching, query.isError]);
  const selected = files.find((file) => file.path === path) ?? files[0];
  const { directories, folders } = useMemo(() => {
    const directories = new Map<string, Entry[]>([['', []]]),
      folders = new Map<string, Entry>();
    for (const file of files) {
      const parts = file.path.split('/');
      let parent = '';
      for (const name of parts.slice(0, -1)) {
        const path = parent ? `${parent}/${name}` : name;
        if (!folders.has(path)) {
          const entry = { key: `directory:${path}`, name, path, pathLabel: path, folder: true };
          folders.set(path, entry);
          directories.set(path, []);
          directories.get(parent)!.push(entry);
        }
        parent = path;
      }
      directories.get(parent)!.push({
        key: `file:${file.path}`,
        name: parts.at(-1)!,
        path: file.path,
        ariaLabel: file.path,
        pathLabel: file.path,
        folder: false,
        badge: badge[file.status],
        badgeLabel: statusLabel[file.status]
      });
    }
    return { directories, folders };
  }, [files]);
  const currentDirectories = useRef(directories);
  currentDirectories.current = directories;
  const load = useCallback(
    async (entry: Entry | null) => ({
      entries: currentDirectories.current.get(entry?.path ?? '') ?? []
    }),
    []
  );
  const reveal = useMemo(() => {
    const parts = selected?.path.split('/').slice(0, -1) ?? [];
    return parts
      .map((_, index) => folders.get(parts.slice(0, index + 1).join('/'))!)
      .filter(Boolean);
  }, [folders, selected?.path]);
  if (query.isError)
    return (
      <section className="repository-review-message" role="alert">
        {query.error.message}
        <Button onClick={reload}>重新读取详情和差异</Button>
      </section>
    );
  if (query.isFetching && page === 1)
    return (
      <p className="repository-review-message" role="status">
        正在读取文件差异…
      </p>
    );
  return (
    <>
      {query.data?.incomplete && (
        <p className="repository-review-message" role="status">
          文件列表达到提供方上限，当前审阅范围不完整，请在仓库中核对剩余变更。
        </p>
      )}
      <div className="repository-review-files">
        <FileNavigationRail>
          <FileNavigator<Entry>
            label={`变更文件（${files.length}）`}
            load={load}
            revision={files.length}
            selectedKey={selected ? `file:${selected.path}` : undefined}
            reveal={reveal}
            onOpen={(entry) => setPath(entry.path)}
            onRefresh={reload}
            notice={
              query.isFetching ? (
                <p role="status">正在读取文件差异…</p>
              ) : query.data?.hasMore ? (
                <Button onClick={() => setPage(page + 1)}>加载更多文件</Button>
              ) : undefined
            }
          />
        </FileNavigationRail>
        <div className="repository-review-diff">
          {selected ? (
            <>
              <div className="repository-review-file-heading">
                <strong>{selected.path}</strong>
                <span>
                  {statusLabel[selected.status]}
                  {selected.additions !== null ? ` · +${selected.additions}` : ''}
                  {selected.deletions !== null ? ` −${selected.deletions}` : ''}
                </span>
                {selected.previousPath && <span>原路径：{selected.previousPath}</span>}
              </div>
              {selected.patch ? (
                <ProjectDiffViewer patch={selected.patch} truncated={selected.patchIncomplete} />
              ) : (
                <p role="status" className="repository-review-message">
                  提供方未返回可显示的文本差异。文件可能为二进制、仅元数据变更或超出读取范围，请在仓库中查看。
                </p>
              )}
            </>
          ) : (
            <p role="status" className="repository-review-message">
              {query.isPending ? '正在读取文件差异…' : '没有可显示的文件变更。'}
            </p>
          )}
        </div>
      </div>
    </>
  );
}
