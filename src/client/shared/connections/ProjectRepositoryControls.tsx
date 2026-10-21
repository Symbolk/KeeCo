import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Input } from '@keeco/components/basic';
import { apiCommand, apiGet } from '@keeco/shared/api';
import {
  repositoryBranchNameSchema,
  type ProjectView,
  type RemoteRepositoryView
} from '@keeco/contracts';

export const projectRepositoryQuery = (id: string) => ({
  queryKey: ['project-repository', id],
  retry: false as const,
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    apiGet<{ project: ProjectView }>(`/api/v1/projects/${encodeURIComponent(id)}`, { signal })
});

export function ProjectRepositoryControls({
  projectId,
  repository,
  connectionId
}: {
  projectId: string;
  repository: RemoteRepositoryView;
  connectionId: string;
}) {
  const client = useQueryClient();
  const current = useQuery(projectRepositoryQuery(projectId));
  const saved = current.data?.project.repository;
  const same = saved?.connectionId === connectionId && saved.externalId === repository.externalId;
  const [branch, setBranch] = useState<string | undefined>();
  const value = branch ?? (same ? saved?.branch : repository.defaultBranch) ?? '';
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(remove = false) {
    if (!current.data || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiCommand<{ project: ProjectView }>(
        `/api/v1/projects/${encodeURIComponent(projectId)}/repository`,
        {
          expectedRevision: current.data.project.revision,
          repository: remove
            ? null
            : {
                provider: repository.provider,
                connectionId,
                externalId: repository.externalId,
                owner: repository.owner,
                repo: repository.name,
                branch: value || null
              }
        }
      );
      client.setQueryData(['project-repository', projectId], result);
      void client.invalidateQueries({ queryKey: ['projects'] });
      setBranch(undefined);
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法保存仓库关联。');
      await current.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="repository-project-link">
      {current.isError && (
        <p role="alert">
          {current.error.message}
          <Button onClick={() => void current.refetch()}>重试</Button>
        </p>
      )}
      {current.data && (
        <>
          <div className="repository-project-link-summary">
            <span>
              {same
                ? '已关联此项目'
                : saved
                  ? `当前关联：${saved.owner}/${saved.repo}`
                  : '尚未关联项目仓库'}
            </span>
            {same && !editing && (
              <>
                <small>常用分支：{saved?.branch ?? '每次选择'}</small>
                <Button onClick={() => setEditing(true)}>管理关联</Button>
              </>
            )}
            {!same && (
              <Button disabled={busy} onClick={() => void save()}>
                {saved ? '改为关联此仓库' : '关联到此项目'}
              </Button>
            )}
          </div>
          {same && editing && (
            <>
              <label>
                常用远端分支
                <Input
                  aria-label="常用远端分支"
                  value={value}
                  placeholder="每次选择"
                  disabled={busy}
                  onChange={(event) => setBranch(event.target.value)}
                />
              </label>
              <div className="repository-browser-actions">
                <Button
                  disabled={
                    busy ||
                    (!!value && !repositoryBranchNameSchema.safeParse(value).success) ||
                    value === (saved?.branch ?? '')
                  }
                  onClick={() => void save()}
                >
                  保存分支
                </Button>
                <Button disabled={busy} onClick={() => void save(true)}>
                  取消关联
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setBranch(undefined);
                    setEditing(false);
                  }}
                >
                  收起
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** Clearing unavailable metadata must not require the revoked external connection. */
export function ProjectRepositoryUnlink({
  projectId,
  onDone
}: {
  projectId: string;
  onDone(): void;
}) {
  const client = useQueryClient();
  const current = useQuery(projectRepositoryQuery(projectId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    if (!current.data || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiCommand<{ project: ProjectView }>(
        `/api/v1/projects/${encodeURIComponent(projectId)}/repository`,
        {
          expectedRevision: current.data.project.revision,
          repository: null
        }
      );
      client.setQueryData(['project-repository', projectId], result);
      void client.invalidateQueries({ queryKey: ['projects'] });
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法取消仓库关联。');
      await current.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {current.data?.project.repository && (
        <Button disabled={busy} onClick={() => void remove()}>
          取消项目仓库关联
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
