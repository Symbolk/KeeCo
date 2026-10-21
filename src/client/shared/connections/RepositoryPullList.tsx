import { RepositoryPullCreate } from './RepositoryPullCreate';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { GitPullRequest } from 'lucide-react';
import type {
  ManagedConnection,
  RemoteRepositoryView,
  RepositoryPullPage,
  RepositoryReviewReference
} from '@keeco/contracts';
import { apiCommand, apiGet } from '@keeco/shared/api';
import { Button } from '@keeco/components/basic/Controls';
import { Select } from '@keeco/components/basic';
import { useProjectOpen } from '../../app/workspace/FileOpenContext';

const operations = ['pull-requests', 'pull-request', 'pull-files'];
export function RepositoryPullList({
  repository,
  connection,
  onOpen
}: {
  repository: RemoteRepositoryView;
  connection: ManagedConnection;
  onOpen(): void;
}) {
  const navigate = useNavigate();
  const workspace = useProjectOpen();
  const client = useQueryClient();
  const [granted, setGranted] = useState(false);
  const [granting, setGranting] = useState(false);
  const [grantError, setGrantError] = useState('');
  const allowed =
    granted || operations.every((operation) => connection.grantedOperations.includes(operation));
  const [page, setPage] = useState(1);
  const [state, setState] = useState<'open' | 'closed' | 'all'>('open');
  const query = useQuery({
    queryKey: ['repository-pulls', connection.connectionId, repository.fullName, state, page],
    enabled: allowed,
    retry: false,
    queryFn: ({ signal }) =>
      apiGet<RepositoryPullPage>('/api/v1/repositories/pulls', {
        query: {
          provider: repository.provider,
          connectionId: connection.connectionId,
          owner: repository.owner,
          repo: repository.name,
          state,
          page,
          perPage: 30
        },
        signal
      })
  });
  async function grant() {
    setGranting(true);
    setGrantError('');
    try {
      await apiCommand(
        `/api/v1/connections/${encodeURIComponent(connection.connectionId)}/operations`,
        { operations }
      );
      setGranted(true);
      void client.invalidateQueries({ queryKey: ['repository-connections'] });
    } catch (error) {
      setGrantError(error instanceof Error ? error.message : '无法更新读取权限。');
    } finally {
      setGranting(false);
    }
  }
  function open(number: number) {
    const reference: RepositoryReviewReference = {
      provider: repository.provider,
      connectionId: connection.connectionId,
      owner: repository.owner,
      repo: repository.name,
      number
    };
    if (workspace?.openRepositoryReview) workspace.openRepositoryReview(reference);
    else navigate(`/session?review=${encodeURIComponent(JSON.stringify(reference))}`);
    onOpen();
  }
  if (!allowed)
    return (
      <section aria-label="合并请求">
        <p>允许此连接读取合并请求和文件差异后，可以在工作区审阅代码。</p>
        <Button disabled={granting} onClick={() => void grant()}>
          允许读取合并请求
        </Button>
        {grantError && <p role="alert">{grantError}</p>}
      </section>
    );
  return (
    <section className="repository-browser" aria-label="合并请求">
      <RepositoryPullCreate repository={repository} connection={connection} onOpen={open} />
      <div className="repository-browser-toolbar">
        <Select
          aria-label="合并请求状态"
          value={state}
          options={[
            { value: 'open', label: '待合并' },
            { value: 'closed', label: '已关闭' },
            { value: 'all', label: '全部' }
          ]}
          onChange={(value) => {
            setState(value);
            setPage(1);
          }}
        />
        <Button disabled={query.isFetching} onClick={() => void query.refetch()}>
          刷新合并请求
        </Button>
      </div>
      {query.isPending && <p role="status">正在读取合并请求…</p>}
      {query.isError && (
        <p role="alert">
          {query.error.message}
          <Button onClick={() => void query.refetch()}>重试</Button>
        </p>
      )}
      {!query.isError && (
        <div className="repository-browser-list">
          {query.data?.pulls.map((pull) => (
            <Button key={pull.number} onClick={() => open(pull.number)}>
              <GitPullRequest size={16} />
              <span>
                <strong>{pull.title}</strong>
                <small>
                  #{pull.number} · {pull.author || '未知作者'} ·{' '}
                  {pull.state === 'merged'
                    ? '已合并'
                    : pull.state === 'closed'
                      ? '已关闭'
                      : pull.draft
                        ? '草稿'
                        : '待合并'}
                </small>
              </span>
            </Button>
          ))}
        </div>
      )}
      {!query.isError && query.data?.pulls.length === 0 && <p>当前筛选下没有合并请求。</p>}
      <div className="repository-browser-actions">
        {page > 1 && (
          <Button disabled={query.isFetching} onClick={() => setPage(page - 1)}>
            上一页
          </Button>
        )}
        {!query.isError && query.data?.hasMore && (
          <Button disabled={query.isFetching} onClick={() => setPage(page + 1)}>
            下一页
          </Button>
        )}
      </div>
    </section>
  );
}
