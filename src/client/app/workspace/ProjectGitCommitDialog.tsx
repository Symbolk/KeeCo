import { useEffect, useRef, useState } from 'react';
import { Input, Modal } from '@keeco/components/basic';
import { Button } from '@keeco/components/basic/Controls';
import {
  projectGitCommitSchema,
  type ProjectGitCommitReview,
  type ProjectGitCommitResult
} from '@keeco/contracts';
import { commitProjectStaged, getProjectCommitPreview } from '../session/projectApi';

export function ProjectGitCommitDialog({
  projectId,
  open,
  onClose,
  onReview,
  onComplete
}: {
  projectId: string;
  open: boolean;
  onClose(): void;
  onReview(path: string): void;
  onComplete(result: ProjectGitCommitResult): void;
}) {
  const [review, setReview] = useState<ProjectGitCommitReview>();
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [identityOpen, setIdentityOpen] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setReview(undefined);
    setLoading(true);
    setError('');
    void getProjectCommitPreview(projectId)
      .then((value) => {
        if (!active) return;
        setReview(value);
        setName((current) => current || value.author.name);
        setEmail((current) => current || value.author.email);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : '无法读取暂存区');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, open, reload]);
  const input = projectGitCommitSchema.safeParse({
    expectedRevision: review?.revision,
    message,
    author: { name, email }
  });
  const identityValid = projectGitCommitSchema.shape.author.safeParse({ name, email }).success;
  const ready = input.success && review && !review.unavailableReason && !loading && !busy;
  const submit = async () => {
    if (!ready || !input.success || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await commitProjectStaged(projectId, input.data);
      setMessage('');
      onComplete(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '提交未完成');
      // Keep the user's message/identity. A fresh explicit review is required before retry.
      setReview(undefined);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      overlaySize="standard"
      title={review?.branch ? `提交到 ${review.branch}` : '提交'}
      okText="提交已暂存内容"
      cancelText="取消"
      confirmLoading={busy}
      okButtonProps={{ disabled: !ready, 'aria-label': '提交已暂存内容' }}
      onOk={() => void submit()}
      onCancel={() => {
        if (!busy) onClose();
      }}
    >
      {loading && <p role="status">正在核对暂存区…</p>}
      {review && (
        <>
          <p>本次提交包含 {review.paths.length} 个已暂存文件。未暂存和未保存的编辑将保留。</p>
          <ul className="workspace-git-commit-files">
            {review.paths.map((path) => (
              <li key={path}>
                <Button disabled={busy} onClick={() => onReview(path)} title="查看已暂存差异">
                  {path}
                </Button>
              </li>
            ))}
          </ul>
          {review.unavailableReason && <p role="alert">{review.unavailableReason}</p>}
        </>
      )}
      <label className="workspace-git-commit-field">
        <span>提交说明</span>
        <Input.TextArea
          aria-label="提交说明"
          autoFocus
          rows={3}
          maxLength={500}
          value={message}
          disabled={busy}
          placeholder="说明这次修改的目的"
          onChange={(event) => setMessage(event.target.value)}
        />
      </label>
      {!loading && (
        <div className="workspace-git-commit-identity">
          <span>{identityValid ? `${name} <${email}>` : '填写提交身份'}</span>
          <Button
            disabled={busy}
            aria-label={identityOpen ? '完成身份编辑' : '修改提交身份'}
            onClick={() => setIdentityOpen((value) => !value)}
          >
            {identityOpen ? '完成' : '修改'}
          </Button>
        </div>
      )}
      {!loading && (identityOpen || !identityValid) && (
        <>
          <label className="workspace-git-commit-field">
            <span>提交者姓名</span>
            <Input
              aria-label="提交者姓名"
              value={name}
              disabled={busy}
              maxLength={100}
              onChange={(event) => {
                setIdentityOpen(true);
                setName(event.target.value);
              }}
            />
          </label>
          <label className="workspace-git-commit-field">
            <span>提交者邮箱</span>
            <Input
              aria-label="提交者邮箱"
              type="email"
              value={email}
              disabled={busy}
              maxLength={254}
              onChange={(event) => {
                setIdentityOpen(true);
                setEmail(event.target.value);
              }}
            />
          </label>
          <p className="workspace-file-notice">
            姓名和邮箱会写入 Git 历史。本次提交不会修改仓库的身份配置。
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <Button disabled={loading || busy} onClick={() => setReload((value) => value + 1)}>
        重新读取暂存区
      </Button>
    </Modal>
  );
}
