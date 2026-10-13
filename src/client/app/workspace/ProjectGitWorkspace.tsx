import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Button } from '@keeco/components/basic/Controls';
import { FileDiff, History, RefreshCw } from 'lucide-react';
import { ApiError } from '@keeco/shared/api';
import { FileTabActions } from '../../shared/agent/FileTabActions';
import {
  getProjectWorkspace,
  getProjectWorkspaceDiff,
  getProjectWorkspaceLog,
  type ProjectWorkspaceStatus
} from '../session/projectApi';
import { parseGitEntry } from './gitEntry';
import { useProjectOpen } from './FileOpenContext';
import './WorkspaceFiles.css';
const CodeEditor = lazy(() => import('@keeco/components/advanced/CodeEditor'));

export function ProjectGitWorkspace({
  projectId,
  actionsContainer
}: {
  projectId: string;
  actionsContainer: HTMLElement | null;
}) {
  const open = useProjectOpen();
  const [status, setStatus] = useState<ProjectWorkspaceStatus>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [selection, setSelection] = useState<{ path?: string; staged: boolean }>({ staged: false });
  const [history, setHistory] = useState(false);
  const [patch, setPatch] = useState<string>();
  const [truncated, setTruncated] = useState(false);
  const [log, setLog] = useState<string[]>();
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail === projectId) setReload((value) => value + 1);
    };
    window.addEventListener('keeco-project-files-changed', changed);
    return () => window.removeEventListener('keeco-project-files-changed', changed);
  }, [projectId]);
  useEffect(() => {
    let active = true;
    setError('');
    setStatus(undefined);
    setPatch(undefined);
    setLog(undefined);
    void getProjectWorkspace(projectId)
      .then((result) => {
        if (active) {
          if (result.status.exitCode !== 0) throw new Error('当前项目尚无可读取的 Git 仓库。');
          setStatus(result.status);
        }
      })
      .catch((cause) => {
        if (active)
          setError(
            cause instanceof ApiError && cause.status === 503
              ? '当前项目尚未启用 Git 工作区。'
              : cause instanceof Error
                ? cause.message
                : 'Git 状态读取失败'
          );
      });
    return () => {
      active = false;
    };
  }, [projectId, reload]);
  useEffect(() => {
    if (!status) return;
    let active = true;
    setPatch(undefined);
    setLog(undefined);
    setError('');
    void (
      history
        ? getProjectWorkspaceLog(projectId).then((result) => {
            if (active) {
              if (result.exitCode !== 0) throw new Error('无法读取提交历史');
              setLog(result.entries);
            }
          })
        : getProjectWorkspaceDiff(projectId, selection.path, selection.staged).then((result) => {
            if (active) {
              if (result.exitCode !== 0) throw new Error('无法读取差异');
              setPatch(result.patch);
              setTruncated(result.truncated);
            }
          })
    ).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Git 读取失败');
    });
    return () => {
      active = false;
    };
  }, [projectId, status, selection, history]);
  const entries = (status?.entries ?? []).map(parseGitEntry).filter((entry) => entry !== null);
  return (
    <div
      className="workspace-git"
      data-ready={Boolean(status)}
      data-tree={Boolean(status && entries.length && !history)}
    >
      <FileTabActions
        container={actionsContainer}
        more={
          <>
            {status && (
              <Button
                htmlType="button"
                aria-label={history ? '查看差异' : '提交历史'}
                title={history ? '查看差异' : '提交历史'}
                onClick={() => setHistory((value) => !value)}
              >
                {history ? <FileDiff size={16} /> : <History size={16} />}
              </Button>
            )}
            <Button
              htmlType="button"
              aria-label="刷新 Git"
              title="刷新 Git"
              onClick={() => setReload((value) => value + 1)}
            >
              <RefreshCw size={16} />
            </Button>
          </>
        }
      />
      {status && entries.length > 0 && !history && (
        <nav className="workspace-git-tree workspace-tree" aria-label="Git 变更文件">
          {status && <small>{status.branch ?? '未命名分支'}</small>}
          {(['unstaged', 'staged'] as const)
            .filter((group) => entries.some((entry) => entry[group]))
            .map((group) => (
              <div key={group}>
                <ControlButton
                  htmlType="button"
                  aria-current={
                    !history && !selection.path && selection.staged === (group === 'staged')
                  }
                  onClick={() => {
                    setHistory(false);
                    setSelection({ staged: group === 'staged' });
                  }}
                >
                  {group === 'staged' ? '已暂存' : '未暂存'}
                </ControlButton>
                <ul>
                  {entries
                    .filter((entry) => entry[group])
                    .map((entry) => (
                      <li key={entry.path}>
                        <ControlButton
                          htmlType="button"
                          title={entry.path}
                          aria-current={
                            !history &&
                            selection.path === entry.path &&
                            selection.staged === (group === 'staged')
                          }
                          onClick={() => {
                            setHistory(false);
                            setSelection({ path: entry.path, staged: group === 'staged' });
                          }}
                        >
                          <FileDiff size={14} />
                          {entry.path}
                        </ControlButton>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          {entries.some((entry) => entry.untracked) && (
            <>
              <small>未跟踪</small>
              <ul>
                {entries
                  .filter((entry) => entry.untracked)
                  .map((entry) => (
                    <li key={entry.path}>
                      <ControlButton
                        htmlType="button"
                        onClick={() => open?.openProjectFile(projectId, entry.path)}
                      >
                        {entry.path}
                      </ControlButton>
                    </li>
                  ))}
              </ul>
            </>
          )}
          {status?.entriesTruncated && <small>变更文件列表已截断</small>}
        </nav>
      )}
      <div className="workspace-git-content">
        {error ? (
          <p role="alert" className="workspace-file-error">
            {error}
          </p>
        ) : history ? (
          log ? (
            <ul className="workspace-git-log">
              {log.length ? (
                log.map((entry) => <li key={entry}>{entry}</li>)
              ) : (
                <li>还没有提交记录</li>
              )}
            </ul>
          ) : (
            <p role="status">读取历史…</p>
          )
        ) : patch === undefined ? (
          <p role="status">读取差异…</p>
        ) : patch ? (
          <>
            <Suspense fallback={<span role="status">正在载入差异…</span>}>
              <CodeEditor
                language="diff"
                value={patch}
                options={{
                  readOnly: true,
                  domReadOnly: true,
                  ariaLabel: 'Git 差异',
                  wordWrap: 'off',
                  renderLineHighlight: 'none'
                }}
              />
            </Suspense>
            {truncated && <p className="workspace-file-notice">差异已截断</p>}
          </>
        ) : (
          <p className="workspace-file-notice">
            {!entries.length
              ? '工作区干净'
              : selection.staged
                ? '没有已暂存的差异'
                : '没有已跟踪文件的未暂存差异'}
          </p>
        )}
      </div>
    </div>
  );
}
