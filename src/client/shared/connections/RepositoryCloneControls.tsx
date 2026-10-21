import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Input, PrimaryActionButton } from '@keeco/components/basic';
import { Button } from '@keeco/components/basic/Controls';
import { FolderOpen, Download } from 'lucide-react';
import { apiCommand, apiGet, createClientIdempotencyKey } from '@keeco/shared/api';
import {
  repositoryCloneDirectorySchema,
  type ManagedConnection,
  type RemoteRepositoryView,
  type RepositoryCloneView
} from '@keeco/contracts';

export function useRepositoryCloneCapability(provider?: string) {
  const catalog = useQuery({
    queryKey: ['connections-catalog'],
    retry: false,
    queryFn: () =>
      apiGet<{ connectors: { connectorId: string; operations: { id: string }[] }[] }>(
        '/api/v1/connectors'
      )
  });
  return (
    catalog.data?.connectors.some(
      (connector) =>
        (!provider || provider === connector.connectorId) &&
        connector.operations?.some((operation) => operation.id === 'clone')
    ) ?? false
  );
}
export function RepositoryCloneControls({
  repository,
  connection
}: {
  repository: RemoteRepositoryView;
  connection: ManagedConnection;
}) {
  const available = useRepositoryCloneCapability(repository.provider);
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<{ token: string; path: string }>();
  const [name, setName] = useState(repository.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [started, setStarted] = useState(false);
  const command = useRef('');
  const working = useRef(false);
  const requiresGrant = !connection.grantedOperations.includes('clone');
  const validName = repositoryCloneDirectorySchema.safeParse(name).success;
  async function choose() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await apiCommand<{ selection: { token: string; path: string } | null }>(
        '/api/v1/projects/local-folder/choose',
        {}
      );
      if (result.selection) {
        setSelection(result.selection);
        command.current = '';
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法选择文件夹。');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function clone() {
    if (working.current || !selection || !validName) return;
    working.current = true;
    setBusy(true);
    setError('');
    command.current ||= createClientIdempotencyKey('repository-clone');
    try {
      if (requiresGrant)
        await apiCommand(
          `/api/v1/connections/${encodeURIComponent(connection.connectionId)}/operations`,
          { operations: ['clone'] }
        );
      await apiCommand<{ clone: RepositoryCloneView }>('/api/v1/repository-clones', {
        provider: repository.provider,
        connectionId: connection.connectionId,
        owner: repository.owner,
        repo: repository.name,
        directoryName: name.trim(),
        selectionToken: selection.token,
        commandKey: command.current
      });
      setStarted(true);
      setOpen(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['repository-clones'] }),
        client.invalidateQueries({ queryKey: ['repository-connections'] })
      ]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '未能确认克隆任务，请重试或查看任务状态。');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  if (!available) return null;
  return (
    <section className="repository-clone-controls">
      {!open ? (
        <Button
          onClick={() => {
            setStarted(false);
            setOpen(true);
            setError('');
          }}
        >
          <Download size={16} />
          克隆到本机
        </Button>
      ) : (
        <>
          <h4>克隆到新文件夹</h4>
          <Button disabled={busy} onClick={() => void choose()}>
            <FolderOpen size={16} />
            {selection ? '更换保存位置' : '选择保存位置'}
          </Button>
          {selection && <p className="repository-clone-path">{selection.path}</p>}
          <Input
            aria-label="仓库文件夹名称"
            aria-invalid={!validName}
            value={name}
            maxLength={100}
            disabled={busy}
            onChange={(event) => {
              setName(event.target.value);
              command.current = '';
            }}
          />
          {!validName && (
            <p role="alert">
              请输入有效的文件夹名称，以文字、数字、下划线或连字符开头，不包含路径分隔符或系统保留名称。
            </p>
          )}
          {requiresGrant && <p>将允许此连接克隆仓库到你选择的本机目录。</p>}
          <p>完成后创建项目。已有同名文件夹不会被覆盖。子模块和 Git LFS 内容需另行获取。</p>
          {error && <p role="alert">{error}</p>}
          <div className="repository-browser-actions">
            <PrimaryActionButton
              loading={busy}
              disabled={!selection || !validName}
              onClick={() => void clone()}
            >
              {requiresGrant ? '允许并开始克隆' : '开始克隆'}
            </PrimaryActionButton>
            <Button disabled={busy} onClick={() => setOpen(false)}>
              取消
            </Button>
          </div>
        </>
      )}
      {started && <p role="status">克隆任务已创建，可以在下方查看进度。关闭窗口后任务会继续。</p>}
    </section>
  );
}
const pending = (job: RepositoryCloneView) =>
  ['queued', 'running', 'canceling'].includes(job.status);
const phases: Record<RepositoryCloneView['phase'], string> = {
  preparing: '准备目录',
  receiving: '接收对象',
  resolving: '整理对象',
  checkout: '写入文件',
  binding: '创建项目',
  finished: '已完成'
};
export function RepositoryCloneJobs({ onOpenProject }: { onOpenProject?: () => void } = {}) {
  const available = useRepositoryCloneCapability();
  const client = useQueryClient();
  const [error, setError] = useState('');
  const [canceling, setCanceling] = useState('');
  const jobs = useQuery({
    queryKey: ['repository-clones'],
    enabled: available,
    retry: false,
    queryFn: ({ signal }) =>
      apiGet<{ clones: RepositoryCloneView[] }>('/api/v1/repository-clones', { signal }),
    refetchInterval: (query) => (query.state.data?.clones.some(pending) ? 1000 : false)
  });
  async function cancel(id: string) {
    setCanceling(id);
    setError('');
    try {
      await apiCommand(`/api/v1/repository-clones/${encodeURIComponent(id)}/cancel`, {});
      await jobs.refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法确认取消状态，请刷新检查。');
    } finally {
      setCanceling('');
    }
  }
  if (!available || (!jobs.isError && !jobs.data?.clones.length)) return null;
  return (
    <section className="repository-clone-jobs">
      <h4>克隆任务</h4>
      {(error || jobs.isError) && (
        <p role="alert">
          {error || '无法读取克隆任务。'}{' '}
          <Button onClick={() => void jobs.refetch()}>刷新任务</Button>
        </p>
      )}
      {jobs.data?.clones.map((job) => (
        <article key={job.id}>
          <strong>{job.repository}</strong>
          <small className="repository-clone-path">{job.destination}</small>
          <p role="status">
            {job.status === 'canceling'
              ? '正在停止…'
              : job.status === 'failed'
                ? '克隆失败'
                : job.status === 'canceled'
                  ? '已停止'
                  : job.status === 'interrupted'
                    ? '需要检查'
                    : phases[job.phase]}
            {job.status === 'running' && job.phasePercent !== null ? ` · ${job.phasePercent}%` : ''}
          </p>
          {job.error && <p>{job.error}</p>}
          {job.status === 'completed' && job.projectId && (
            <Link
              to={`/session?project=${encodeURIComponent(job.projectId)}`}
              onClick={() => {
                onOpenProject?.();
                window.dispatchEvent(new Event('keeco-projects-changed'));
                void client.invalidateQueries({ queryKey: ['projects'] });
              }}
            >
              打开项目
            </Link>
          )}
          {pending(job) && (
            <Button
              disabled={job.status === 'canceling' || canceling === job.id}
              onClick={() => void cancel(job.id)}
            >
              停止克隆
            </Button>
          )}
        </article>
      ))}
    </section>
  );
}
