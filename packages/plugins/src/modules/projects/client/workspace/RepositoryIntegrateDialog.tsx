import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import type {
  RepositoryComparisonReference,
  RepositoryIntegrateReview,
  RepositoryIntegrateResult
} from '@keeco/contracts';
import { apiCommand, apiGet } from '@keeco/shared/api';
import { Button, Checkbox, Modal } from '@keeco/components/basic';
import './RepositoryIntegrateDialog.css';
import { useProjectOpen } from '@keeco/shared/pluginUI/fileNavigation';

export function RepositoryIntegrateDialog({
  reference,
  comparisonRevision,
  onClose
}: {
  reference: RepositoryComparisonReference;
  comparisonRevision: string;
  onClose(): void;
}) {
  useInterfaceLanguage();
  const workspace = useProjectOpen();
  const [review, setReview] = useState<RepositoryIntegrateReview>();
  const [result, setResult] = useState<RepositoryIntegrateResult>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [reload, setReload] = useState(0);
  const pending = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setReview(undefined);
    setError('');
    setAllowed(false);
    void (async () => {
      await apiCommand(
        `/api/v1/connections/${reference.connectionId}/operations`,
        { operations: ['integrate-review'] },
        { signal: controller.signal }
      );
      const response = await apiGet<{ review: RepositoryIntegrateReview }>(
        '/api/v1/repositories/integrate-review',
        {
          query: { ...reference, expectedComparisonRevision: comparisonRevision },
          signal: controller.signal
        }
      );
      if (!controller.signal.aborted) setReview(response.review);
    })()
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : interfaceCopy('无法审阅合入范围。'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reference, comparisonRevision, reload]);
  async function apply() {
    if (!review || review.unavailableReason || !allowed || pending.current || loading || result)
      return;
    pending.current = true;
    setBusy(true);
    setError('');
    let requested = false;
    try {
      if (
        workspace?.beforeFileChange &&
        !(await workspace.beforeFileChange(reference.projectId, ''))
      ) {
        setError(interfaceCopy('请先保存编辑器草稿，或完成正在进行的文件操作。'));
        return;
      }
      if (!alive.current) return;
      await apiCommand(`/api/v1/connections/${reference.connectionId}/operations`, {
        operations: ['integrate']
      });
      if (!alive.current) return;
      requested = true;
      const response = await apiCommand<{ result: RepositoryIntegrateResult }>(
        '/api/v1/repositories/integrate',
        {
          ...reference,
          expectedComparisonRevision: comparisonRevision,
          expectedRevision: review.revision,
          confirm: true
        }
      );
      if (alive.current) setResult(response.result);
    } catch (cause) {
      if (alive.current) {
        setError(cause instanceof Error ? cause.message : interfaceCopy('合入未完成。'));
        setReview(undefined);
        setAllowed(false);
        if (requested)
          setResult({
            state: 'unknown',
            notice: interfaceCopy('请先核对当前 Git 状态，部分文件或分支可能已更新。')
          });
      }
    } finally {
      if (requested)
        window.dispatchEvent(
          new CustomEvent('keeco-project-files-changed', { detail: reference.projectId })
        );
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={interfaceCopy('合入远端更新')}
      overlaySize="standard"
      footer={null}
      onCancel={() => {
        if (!busy) onClose();
      }}
    >
      <div className="repository-integrate">
        <p className="repository-integrate-source">
          {reference.owner}/{reference.repo} · {reference.branch}
        </p>
        {loading && (
          <StatusNotice as="p" tone="loading" role="status">
            {interfaceCopy('正在核对项目分支、文件和合入范围…')}
          </StatusNotice>
        )}
        {error && (
          <StatusNotice as="p" tone="error" role="alert">
            {error}
          </StatusNotice>
        )}
        {result ? (
          <>
            <StatusNotice as="p" tone="info" role="status">
              {result.notice}
            </StatusNotice>
            {workspace && (
              <Button
                onClick={() => {
                  workspace.openGit(reference.projectId);
                  onClose();
                }}
              >
                {interfaceCopy('查看源代码管理')}
              </Button>
            )}
          </>
        ) : review ? (
          <>
            <p className="repository-integrate-target">
              {interfaceCopy('项目分支：')}
              {review.localBranch ?? interfaceCopy('未选择')} · {review.localCommit?.slice(0, 10)} →{' '}
              {review.remoteCommit.slice(0, 10)}
            </p>
            <StatusNotice
              as="p"
              tone={
                review.mode === 'fast-forward'
                  ? 'info'
                  : review.mode === 'merge'
                    ? 'info'
                    : review.mode === 'current'
                      ? 'info'
                      : 'warning'
              }
            >
              {review.mode === 'fast-forward'
                ? interfaceCopy('将项目分支快进到此远端提交，同时更新工作文件。')
                : review.mode === 'merge'
                  ? interfaceCopy(
                      '两端历史已分叉。将生成合并结果，随后在源代码管理中审阅并完成合并提交；有冲突时先解决冲突。'
                    )
                  : review.mode === 'current'
                    ? interfaceCopy('项目已包含此远端提交。')
                    : interfaceCopy('当前无法合入。')}
            </StatusNotice>
            <Disclosure>
              <Disclosure.Summary>
                {interfaceCopy('查看 ')}
                {review.affectedPaths.length} {interfaceCopy(' 个文件的合入范围')}
              </Disclosure.Summary>
              <ul>
                {review.affectedPaths.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            </Disclosure>
            {review.unavailableReason ? (
              <StatusNotice as="p" tone="warning" role="alert">
                {review.unavailableReason}
              </StatusNotice>
            ) : (
              review.mode !== 'current' && (
                <>
                  <Checkbox
                    checked={allowed}
                    disabled={busy}
                    onChange={(event) => setAllowed(event.target.checked)}
                  >
                    {interfaceCopy('允许此连接合入当前项目')}
                  </Checkbox>
                  <div>
                    <Button
                      type="primary"
                      disabled={!allowed || busy || loading}
                      onClick={() => void apply()}
                    >
                      {busy ? interfaceCopy('正在合入…') : interfaceCopy('确认合入')}
                    </Button>
                  </div>
                </>
              )
            )}
            {!busy && (
              <Button onClick={() => setReload((value) => value + 1)}>
                {interfaceCopy('重新核对合入范围')}
              </Button>
            )}
          </>
        ) : (
          !loading && (
            <Button onClick={() => setReload((value) => value + 1)}>
              {interfaceCopy('重新核对合入范围')}
            </Button>
          )
        )}
      </div>
    </Modal>
  );
}
