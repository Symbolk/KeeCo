import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState } from 'react';
import { Modal, UnifiedSearchInput } from '@keeco/components/basic';
import { Button } from '@keeco/components/basic/Controls';
import { Check, GitBranch, Plus } from 'lucide-react';
import {
  projectGitBranchChangeSchema,
  type ProjectGitBranchesReview,
  type ProjectGitBranchResult
} from '@keeco/contracts';
import { changeProjectBranch, getProjectBranches } from '@keeco/plugins/projects/client/projectApi';
import { useProjectOpen } from '@keeco/shared/pluginUI/fileNavigation';
import './WorkspaceFiles.css';

export function ProjectGitBranchDialog({
  projectId,
  open,
  allowCreate = true,
  onClose,
  onComplete
}: {
  projectId: string;
  open: boolean;
  allowCreate?: boolean;
  onClose(): void;
  onComplete(result: ProjectGitBranchResult): void;
}) {
  useInterfaceLanguage();
  const project = useProjectOpen();
  const [review, setReview] = useState<ProjectGitBranchesReview>();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (open) setQuery('');
  }, [projectId, open]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setReview(undefined);
    setLoading(true);
    setError('');
    void getProjectBranches(projectId)
      .then((value) => {
        if (active) setReview(value);
      })
      .catch((cause) => {
        if (active)
          setError(cause instanceof Error ? cause.message : interfaceCopy('无法读取分支'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, open, reload]);
  const change = async (action: 'create' | 'switch', name: string) => {
    if (!review || review.unavailableReason || loading || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    let requested = false;
    try {
      if (project?.beforeFileChange && !(await project.beforeFileChange(projectId, ''))) {
        setError(interfaceCopy('请先完成正在进行的文件操作，或保存编辑器草稿后再切换。'));
        return;
      }
      requested = true;
      const result = await changeProjectBranch(projectId, {
        action,
        name,
        expectedRevision: review.revision
      });
      setQuery('');
      onComplete(result);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : interfaceCopy('分支切换未完成，请刷新检查实际状态。')
      );
      setReview(undefined);
    } finally {
      if (requested)
        window.dispatchEvent(new CustomEvent('keeco-project-files-changed', { detail: projectId }));
      pending.current = false;
      setBusy(false);
    }
  };
  const name = query.trim();
  const canCreate =
    allowCreate &&
    review &&
    !review.branches.some((branch) => branch.name === name) &&
    projectGitBranchChangeSchema.safeParse({
      action: 'create',
      name,
      expectedRevision: review.revision
    }).success;
  const disabled = busy || loading || !!review?.unavailableReason;
  return (
    <Modal
      open={open}
      overlaySize="standard"
      title={interfaceCopy('切换分支')}
      footer={null}
      onCancel={() => {
        if (!busy) onClose();
      }}
    >
      <UnifiedSearchInput
        autoFocus
        aria-label={allowCreate ? interfaceCopy('搜索或创建分支') : interfaceCopy('搜索分支')}
        placeholder={
          allowCreate ? interfaceCopy('搜索分支，或输入新分支名称') : interfaceCopy('搜索分支')
        }
        value={query}
        disabled={busy}
        onChange={(event) => setQuery(event)}
      />
      {review && (
        <StatusNotice as="p" tone="info" className="workspace-file-notice">
          {interfaceCopy('当前：')}
          {review.current ??
            interfaceCopy('游离 HEAD · {{v0}}', {
              v0: review.head?.slice(0, 8) ?? interfaceCopy('无提交')
            })}
        </StatusNotice>
      )}
      {loading && (
        <StatusNotice as="p" tone="loading" role="status">
          {interfaceCopy('正在读取分支…')}
        </StatusNotice>
      )}
      {busy && (
        <StatusNotice as="p" tone="loading" role="status">
          {interfaceCopy('正在切换分支…')}
        </StatusNotice>
      )}
      <div
        className="workspace-git-branches"
        aria-label={interfaceCopy('本地分支')}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
          );
          if (!buttons.length) return;
          event.preventDefault();
          const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
          buttons[
            (at + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length
          ]?.focus();
        }}
      >
        {canCreate && (
          <Button disabled={disabled} onClick={() => void change('create', name)}>
            <Plus size={16} />
            <span>
              {interfaceCopy('创建并切换到“')}
              {name}”
              <small>
                {interfaceCopy('基于当前 ')}
                {review.current ?? interfaceCopy('提交')}
              </small>
            </span>
          </Button>
        )}
        {review?.branches
          .filter((branch) => branch.name.toLocaleLowerCase().includes(name.toLocaleLowerCase()))
          .map((branch) => (
            <Button
              key={branch.name}
              disabled={disabled || branch.checkedOutElsewhere}
              aria-current={branch.name === review.current ? true : undefined}
              aria-label={interfaceCopy('切换到 {{v0}}', { v0: branch.name })}
              onClick={() => {
                if (branch.name === review.current) onClose();
                else void change('switch', branch.name);
              }}
            >
              {branch.name === review.current ? <Check size={16} /> : <GitBranch size={16} />}
              <span>
                {branch.name}
                <small>
                  {branch.checkedOutElsewhere
                    ? interfaceCopy('已在其他工作树中打开')
                    : branch.name === review.current
                      ? interfaceCopy('当前分支')
                      : allowCreate
                        ? branch.commit?.slice(0, 8)
                        : null}
                </small>
              </span>
            </Button>
          ))}
      </div>
      {review?.truncated && (
        <StatusNotice as="p" tone="info" className="workspace-file-notice">
          {interfaceCopy('仅显示最近更新的 500 个本地分支。')}
        </StatusNotice>
      )}
      {review?.unavailableReason && (
        <StatusNotice as="p" tone="warning" role="alert">
          {review.unavailableReason}
        </StatusNotice>
      )}
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      )}
      <Button disabled={loading || busy} onClick={() => setReload((value) => value + 1)}>
        {interfaceCopy('刷新分支')}
      </Button>
    </Modal>
  );
}
