import { useRef, useState } from 'react';
import { Button, Flex, Modal } from '@keeco/components/basic';
import { WorkflowReleaseRun } from '@keeco/shared/authoring/agentWorkflow/components/WorkflowReleaseRun';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { ApiError, apiProblemCode } from '@keeco/shared/api/errors';
import { workflowInstallationApi, type Workflow } from '@keeco/shared/api';
import { useWorkflowInstallations } from '@keeco/shared/hooks/workflowInstallations';
import { useSelfWorkflows } from '@keeco/shared/hooks';
import { formatFullDateTime } from '@keeco/shared/domain';

function failure(error: unknown) {
  const code = error instanceof ApiError ? apiProblemCode(error) : undefined;
  if (code === 'workflow_installation_conflict') return '安装状态已变化，请核对当前状态后重试。';
  if (code === 'agent_release_revoked' || code === 'workflow_release_not_found')
    return '该发布版本已不可用，请重新选择。';
  if (code === 'workflow_installation_not_authorized' || code === 'resource_denied')
    return '当前没有此工作流的使用权限。';
  return '操作结果未确认，请刷新安装状态后重试。';
}

export function WorkflowInstallationActions({
  workflowId,
  workflow
}: {
  workflowId: string;
  workflow?: Workflow;
}) {
  useInterfaceLanguage();
  const installations = useWorkflowInstallations();
  const catalog = useSelfWorkflows();
  const row = installations.data?.find((item) => item.workflowId === workflowId);
  const active = row?.status === 'installed';
  const release = workflow?.latestRelease;
  const updateAvailable =
    active && release && release.id !== row.releaseId && workflow?.installable;
  const [pending, setPending] = useState(false);
  const [run, setRun] = useState<typeof row>();
  const [error, setError] = useState('');
  const lock = useRef(false);
  const refresh = async () => {
    await Promise.all([installations.refetch(), catalog.refetch()]);
  };
  const change = async (action: 'install' | 'update' | 'remove') => {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError('');
    try {
      if (action === 'remove' && row) await workflowInstallationApi.remove(row);
      else if (release) {
        if (row) await workflowInstallationApi.update(row, release.id);
        else await workflowInstallationApi.install(workflowId, release.id);
      }
    } catch (reason) {
      setError(failure(reason));
    } finally {
      await refresh();
      lock.current = false;
      setPending(false);
    }
  };
  const disabled =
    pending || installations.isPending || installations.isFetching || installations.isError;
  let recoverable = false;
  try {
    recoverable =
      !!row &&
      !!sessionStorage.getItem(`workflow-installed-run:${row.ownerId ?? row.accountId}:${row.id}`);
  } catch {
    /* The launch form reports unavailable browser storage. */
  }
  return (
    <Flex vertical gap={8}>
      <span role="status">
        {interfaceCopy(
          pending
            ? '正在更新安装状态'
            : installations.isPending
              ? '正在读取安装状态'
              : installations.isError
                ? active
                  ? '上次读取为已安装'
                  : '安装状态未读取'
                : active
                  ? '已安装'
                  : '未安装'
        )}
      </span>
      <Flex gap={8} wrap>
        {active && (
          <Button color="primary" disabled={disabled} onClick={() => setRun(row)}>
            {interfaceCopy('开始任务')}
          </Button>
        )}
        {!active && row && recoverable && (
          <Button type="text" onClick={() => setRun(row)}>
            {interfaceCopy('找回上次任务')}
          </Button>
        )}
        {!active && workflow?.installable && release && (
          <Button
            color="primary"
            disabled={disabled || catalog.isError || catalog.isFetching}
            loading={pending}
            onClick={() => void change('install')}
          >
            {interfaceCopy(row ? '重新安装' : '安装')}
          </Button>
        )}
        {updateAvailable && (
          <Button
            color="primary"
            disabled={disabled || catalog.isError || catalog.isFetching}
            loading={pending}
            onClick={() => void change('update')}
          >
            {interfaceCopy('更新安装')}
          </Button>
        )}
        {active && (
          <Button type="text" disabled={disabled} onClick={() => void change('remove')}>
            {interfaceCopy('移除安装')}
          </Button>
        )}
        {installations.isError && (
          <Button type="text" loading={installations.isFetching} onClick={() => void refresh()}>
            {interfaceCopy('刷新安装状态')}
          </Button>
        )}
      </Flex>
      <Modal
        open={!!run}
        title={workflow?.name ?? interfaceCopy('工作流')}
        overlaySize="standard"
        footer={null}
        onCancel={() => setRun(undefined)}
        destroyOnHidden
      >
        {run && <WorkflowReleaseRun installation={run} onSessionOpened={() => setRun(undefined)} />}
      </Modal>
      {updateAvailable && (
        <p>
          {interfaceCopy('更新为 {{v0}} 发布的版本。更新或移除安装不会停止已开始的任务。', {
            v0: formatFullDateTime(release.createdAt)
          })}
        </p>
      )}
      {active && !updateAvailable && <p>{interfaceCopy('移除安装不会停止已开始的任务。')}</p>}
      {(error || installations.isError) && (
        <p role="alert">{interfaceCopy(error || '安装状态读取失败，请刷新后重试。')}</p>
      )}
      {catalog.isError && (
        <p role="alert">
          {interfaceCopy('发布信息读取失败。')}
          <Button type="text" onClick={() => void catalog.refetch()}>
            {interfaceCopy('刷新发布信息')}
          </Button>
        </p>
      )}
    </Flex>
  );
}
