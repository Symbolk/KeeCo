import { useEffect, useRef, useState } from 'react';
import { Modal, Switch } from 'antd';
import { Pencil } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ProjectMemoryView } from '@keeco/contracts';
import { projectMemoryApi } from '../../shared/api/projectMemory';
import { createClientIdempotencyKey } from '../../shared/api/idempotency';
import { ApiError } from '@tlaic/shared/api';
import { projectMessage } from './ProjectControls';

/** One Markdown document per project. Version and enabled state are metadata. */
export function ProjectMemory({
  projectId,
  active,
  onBrowse
}: {
  projectId: string;
  active: boolean;
  onBrowse?: () => void;
}) {
  const [document, setDocument] = useState<ProjectMemoryView>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [editor, setEditor] = useState<ProjectMemoryView>();
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const command = useRef('');
  useEffect(() => {
    let current = true;
    setError('');
    void projectMemoryApi
      .read(projectId)
      .then((result) => {
        if (current) setDocument(result);
      })
      .catch((cause) => {
        if (current) setError(projectMessage(cause));
      });
    return () => {
      current = false;
    };
  }, [projectId, retry]);
  function edit() {
    if (!document) return;
    command.current = createClientIdempotencyKey('project-memory');
    setSaveError('');
    setEditor(document);
  }
  function change(changes: Partial<ProjectMemoryView>) {
    command.current = createClientIdempotencyKey('project-memory');
    setEditor((value) => (value ? { ...value, ...changes } : value));
  }
  async function save() {
    if (!editor || !active || working.current) return;
    working.current = true;
    setBusy(true);
    setSaveError('');
    try {
      await projectMemoryApi.save(projectId, {
        commandId: command.current,
        expectedRevision: editor.revision,
        memory: { text: editor.memory.text },
        enabled: editor.enabled
      });
      setEditor(undefined);
      setRetry((value) => value + 1);
    } catch (cause) {
      setSaveError(
        cause instanceof ApiError && cause.status === 409
          ? '项目记忆已有更新。你的编辑仍保留在这里，请复制需要的内容，关闭后刷新并重新编辑。'
          : projectMessage(cause)
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="sess-project-home-section sess-project-memory" aria-label="项目记忆">
      <div className="sess-project-section-heading">
        <h3>
          项目记忆
          {document?.revision ? (
            <span className="sess-muted"> · {document.enabled ? '已启用' : '已停用'}</span>
          ) : null}
        </h3>
        <div className="sess-project-actions">
          {onBrowse ? (
            <button className="sess-text-button" onClick={onBrowse}>
              查看记忆
            </button>
          ) : (
            <button className="sess-text-button" onClick={() => setRetry((v) => v + 1)}>
              刷新
            </button>
          )}
          <button
            className="sess-text-button"
            disabled={!active || !document || Boolean(error)}
            onClick={edit}
          >
            <Pencil size={14} />
            编辑记忆
          </button>
        </div>
      </div>
      <p className="sess-muted sess-project-context-note">
        用一份 Markdown 文本保存项目的事实、决策与工作约定，供本项目中仅自己参与的会话使用。
      </p>
      {error ? (
        <p role="alert">
          {error}
          <button className="sess-text-button" onClick={() => setRetry((v) => v + 1)}>
            重试
          </button>
        </p>
      ) : !document ? (
        <p role="status" className="sess-muted">
          读取记忆…
        </p>
      ) : document.memory.text.trim() ? (
        <div className={'sess-project-memory-document' + (onBrowse ? ' is-preview' : '')}>
          <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>
            {document.memory.text}
          </ReactMarkdown>
        </div>
      ) : (
        <p className="sess-muted">还没有项目记忆。写下值得长期沿用的结论与约定。</p>
      )}
      {!onBrowse && document?.updatedAt ? (
        <p className="sess-muted sess-project-context-note">
          更新于 {new Date(document.updatedAt).toLocaleString()}
        </p>
      ) : null}
      <Modal
        open={Boolean(editor)}
        title="编辑项目记忆"
        okText="保存"
        cancelText="取消"
        confirmLoading={busy}
        onCancel={() => {
          if (!working.current) setEditor(undefined);
        }}
        onOk={() => void save()}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
        okButtonProps={{ disabled: !active }}
        width={720}
      >
        {editor ? (
          <div className="sess-project-form">
            <label>
              记忆正文
              <textarea
                rows={14}
                maxLength={1_000_000}
                value={editor.memory.text}
                disabled={busy || !active}
                onChange={(e) => change({ memory: { text: e.target.value } })}
                placeholder={'# 项目背景\n\n## 已确认的决策\n\n## 工作约定'}
              />
            </label>
            <div className="sess-project-memory-enabled">
              <Switch
                aria-label="启用项目记忆"
                checked={editor.enabled}
                disabled={busy || !active}
                onChange={(enabled) => change({ enabled })}
              />
              <span>用于后续会话</span>
            </div>
            <p className="sess-muted">
              支持 Markdown。停用后保留正文；若旧回复引用了变更前的记忆，请新建会话继续。
            </p>
            {saveError ? <p role="alert">{saveError}</p> : null}
          </div>
        ) : null}
      </Modal>
    </section>
  );
}
