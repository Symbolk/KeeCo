import { ContentState } from '@keeco/components/basic/ContentState';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { MultilineInput } from '@keeco/components/basic/TextFields';
import { useEffect, useRef, useState } from 'react';
import { Modal, Switch } from '@keeco/components/basic';
import { Pencil } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { MemoryDocumentView, SaveProjectMemory } from '@keeco/contracts';
import { createClientIdempotencyKey } from '../../shared/api/idempotency';
import { projectMessage } from './ProjectControls';

/** Shared editor for the existing five Markdown memory scopes. */
export function MemoryDocument({
  label,
  active,
  onBrowse,
  standalone = false,
  emptyDescription,
  read,
  write
}: {
  label: string;
  active: boolean;
  onBrowse?: () => void;
  standalone?: boolean;
  emptyDescription?: string;
  read: () => Promise<MemoryDocumentView>;
  write: (input: SaveProjectMemory & { private: boolean }) => Promise<unknown>;
}) {
  const Heading = standalone ? 'h1' : 'h3';
  const [document, setDocument] = useState<MemoryDocumentView>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [editor, setEditor] = useState<MemoryDocumentView>();
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const command = useRef('');
  useEffect(() => {
    let current = true;
    setError('');
    setDocument(undefined);
    void read()
      .then((result) => {
        if (current) setDocument(result);
      })
      .catch((cause) => {
        if (current) setError(projectMessage(cause));
      });
    return () => {
      current = false;
    };
  }, [read, retry]);
  function edit() {
    if (!document) return;
    command.current = createClientIdempotencyKey('memory');
    setSaveError('');
    setEditor(document);
  }
  function change(changes: Partial<MemoryDocumentView>) {
    command.current = createClientIdempotencyKey('memory');
    setEditor((value) => (value ? { ...value, ...changes } : value));
  }
  async function save() {
    if (!editor || !active || working.current) return;
    working.current = true;
    setBusy(true);
    setSaveError('');
    try {
      await write({
        commandId: command.current,
        memory: { text: editor.memory.text },
        enabled: editor.enabled,
        private: editor.private
      });
      setEditor(undefined);
      setRetry((value) => value + 1);
    } catch (cause) {
      setSaveError(projectMessage(cause));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className={`sess-project-home-section sess-project-memory${standalone ? ' is-standalone' : ''}`}
      aria-label={label}
    >
      {!(emptyDescription && document && !error && !document.memory.text.trim()) ? (
        <div className="sess-project-section-heading">
          <Heading>
            {label}
            {document?.updatedAt ? (
              <span className="sess-muted"> · {document.enabled ? '已启用' : '已停用'}</span>
            ) : null}
          </Heading>
          <div className="sess-project-actions">
            {onBrowse ? (
              <ControlButton className="sess-text-button" onClick={onBrowse}>
                查看记忆
              </ControlButton>
            ) : (
              <ControlButton className="sess-text-button" onClick={() => setRetry((v) => v + 1)}>
                刷新
              </ControlButton>
            )}
            <ControlButton
              className="sess-text-button"
              disabled={!active || !document || Boolean(error)}
              onClick={edit}
            >
              <Pencil size={14} />
              编辑记忆
            </ControlButton>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert">
          {error}
          <ControlButton className="sess-text-button" onClick={() => setRetry((v) => v + 1)}>
            重试
          </ControlButton>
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
      ) : emptyDescription ? (
        <ContentState
          layout="fill"
          title={`还没有${label}`}
          description={emptyDescription}
          actions={
            <ControlButton disabled={!active} onClick={edit}>
              编辑记忆
            </ControlButton>
          }
        />
      ) : standalone ? (
        <ContentState layout="fill" title={`还没有${label}。`} />
      ) : (
        <p className="sess-muted">还没有{label}。</p>
      )}
      {!onBrowse && document?.memory.text.trim() && document.updatedAt ? (
        <p className="sess-muted sess-project-context-note">
          更新于 {new Date(document.updatedAt).toLocaleString()}
        </p>
      ) : null}
      <Modal
        open={Boolean(editor)}
        title={`编辑${label}`}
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
        overlaySize="standard"
      >
        {editor ? (
          <div className="sess-project-form">
            <label>
              记忆正文
              <MultilineInput
                rows={14}
                maxLength={1_000_000}
                value={editor.memory.text}
                disabled={busy || !active}
                onChange={(e) => change({ memory: { text: e.target.value } })}
                placeholder="输入 Markdown 正文"
              />
            </label>
            <div className="sess-project-memory-enabled">
              <Switch
                aria-label={`启用${label}`}
                checked={editor.enabled}
                disabled={busy || !active}
                onChange={(enabled) => change({ enabled })}
              />
              <span>用于会话</span>
            </div>
            {saveError ? <p role="alert">{saveError}</p> : null}
          </div>
        ) : null}
      </Modal>
    </section>
  );
}
