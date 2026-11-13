import './MemoryDocument.css';
import { useSettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { ContentState } from '@keeco/components/basic/ContentState';
import { Button as ControlButton } from '@keeco/components/basic';
import { MultilineInput } from '@keeco/components/basic/TextFields';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Switch } from '@keeco/components/basic';
import { Pencil } from 'lucide-react';
import { Disclosure } from '@keeco/components/basic/Disclosure';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { MemoryDocumentView, SaveProjectMemory, MemoryScopeRef } from '@keeco/contracts';
import { MemoryReview } from './MemoryReview';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { projectMessage } from './errors';

/** Shared editor for the existing five Markdown memory scopes. */
export function MemoryDocument({
  label,
  active,
  onBrowse,
  standalone = false,
  emptyDescription,
  labelVisible = true,
  readOnlyPresentation = false,
  actions,
  scope,
  read,
  write
}: {
  label: string;
  active: boolean;
  onBrowse?: () => void;
  standalone?: boolean;
  emptyDescription?: string;
  labelVisible?: boolean;
  readOnlyPresentation?: boolean;
  actions?: ReactNode;
  scope?: MemoryScopeRef;
  read: () => Promise<MemoryDocumentView>;
  write: (input: SaveProjectMemory & { private: boolean }) => Promise<unknown>;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const settings = useSettingsLayout();
  const Heading = settings ? 'h2' : standalone ? 'h1' : 'h2';
  const [document, setDocument] = useState<MemoryDocumentView>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [editor, setEditor] = useState<MemoryDocumentView>();
  const [saveError, setSaveError] = useState('');
  const [latest, setLatest] = useState<MemoryDocumentView>();
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const command = useRef('');
  const hasContent = Boolean(document?.memory.text.trim());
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
    setLatest(undefined);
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
        expectedRevision: editor.revision,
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
  async function compareLatest() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      setLatest(await read());
    } catch (cause) {
      setSaveError(projectMessage(cause));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className={`memory-section memory-document${standalone ? ' is-standalone' : ''}`}
      aria-label={label}
    >
      {!(emptyDescription && document && !error && !document.memory.text.trim()) ? (
        <div className="memory-heading">
          {labelVisible ? (
            <Heading>
              {label}
              {document?.updatedAt ? (
                <span className="memory-muted">
                  {' '}
                  · {document.enabled ? interfaceCopy('已启用') : interfaceCopy('已停用')}
                </span>
              ) : null}
            </Heading>
          ) : document?.updatedAt && !document.enabled ? (
            <span className="memory-muted">{interfaceCopy('已停用')}</span>
          ) : null}
          <div className="memory-actions">
            {!readOnlyPresentation && (hasContent || !standalone) && (
              <ControlButton
                type="text"
                disabled={!active || !document || Boolean(error)}
                onClick={edit}
              >
                <Pencil size={14} />
                {interfaceCopy('编辑记忆')}
              </ControlButton>
            )}
            {onBrowse ? (
              <ControlButton type="text" onClick={onBrowse}>
                {interfaceCopy('查看记忆')}
              </ControlButton>
            ) : document && !error ? (
              <Disclosure className="memory-more">
                <Disclosure.Summary>{interfaceCopy('更多操作')}</Disclosure.Summary>
                <div className="memory-more-actions">
                  {hasContent && actions}
                  {scope && (hasContent || document.revision > 0) ? (
                    <MemoryReview
                      scope={scope}
                      document={document}
                      active={active}
                      review={(base, text) => {
                        command.current = createClientIdempotencyKey('memory');
                        setSaveError('');
                        setLatest(undefined);
                        setEditor({ ...base, memory: { text } });
                      }}
                    />
                  ) : null}
                  <ControlButton type="text" onClick={() => setRetry((v) => v + 1)}>
                    {interfaceCopy('刷新')}
                  </ControlButton>
                </div>
              </Disclosure>
            ) : null}
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert">
          {error}
          <ControlButton type="text" onClick={() => setRetry((v) => v + 1)}>
            {interfaceCopy('重试')}
          </ControlButton>
        </p>
      ) : !document ? (
        <p role="status" className="memory-muted">
          {interfaceCopy('读取记忆…')}
        </p>
      ) : document.memory.text.trim() ? (
        <div className={'memory-document-body' + (onBrowse ? ' is-preview' : '')}>
          <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml>
            {document.memory.text}
          </ReactMarkdown>
        </div>
      ) : emptyDescription ? (
        <ContentState
          layout="fill"
          title={interfaceCopy('还没有{{v0}}', { v0: label })}
          description={emptyDescription}
          actions={
            <ControlButton type="primary" disabled={!active} onClick={edit}>
              {interfaceCopy('编辑记忆')}
            </ControlButton>
          }
        />
      ) : standalone ? (
        <ContentState
          layout="fill"
          title={interfaceCopy('还没有{{v0}}。', { v0: label })}
          actions={
            active ? (
              <ControlButton type="primary" onClick={edit}>
                {interfaceCopy('添加记忆')}
              </ControlButton>
            ) : undefined
          }
        />
      ) : (
        <p className="memory-muted">
          {interfaceCopy('还没有')}
          {label}。
        </p>
      )}
      {!onBrowse && document?.memory.text.trim() && document.updatedAt ? (
        <p className="memory-muted memory-note">
          {interfaceCopy('更新于 ')}
          {new Date(document.updatedAt).toLocaleString(interfaceLocale())}
        </p>
      ) : null}
      <Modal
        open={Boolean(editor)}
        title={interfaceCopy('编辑{{v0}}', { v0: label })}
        okText={interfaceCopy('保存')}
        cancelText={interfaceCopy('取消')}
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
          <div className="memory-form">
            <label>
              {interfaceCopy('记忆正文')}
              <MultilineInput
                rows={14}
                maxLength={1_000_000}
                value={editor.memory.text}
                disabled={busy || !active}
                onChange={(e) => change({ memory: { text: e.target.value } })}
                placeholder={interfaceCopy('写下需要记住的偏好、事实或约定')}
              />
            </label>
            <div className="memory-document-enabled">
              <Switch
                aria-label={interfaceCopy('启用{{v0}}', { v0: label })}
                checked={editor.enabled}
                disabled={busy || !active}
                onChange={(enabled) => change({ enabled })}
              />
              <span>{interfaceCopy('用于会话')}</span>
            </div>
            {saveError ? <p role="alert">{saveError}</p> : null}
            {saveError ? (
              <ControlButton
                type="text"

                disabled={busy}
                onClick={() => void compareLatest()}
              >
                {interfaceCopy('对照最新版本')}
              </ControlButton>
            ) : null}
            {latest ? (
              <section aria-label={interfaceCopy('最新版本')}>
                <h2>
                  {interfaceCopy('最新版本')} · #{latest.revision}
                </h2>
                <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {latest.memory.text}
                </pre>
                <p>{interfaceCopy('草稿正文保留。请合并最新内容后保存。')}</p>
                <ControlButton
                  type="text"

                  disabled={busy}
                  onClick={() => {
                    command.current = createClientIdempotencyKey('memory');
                    setEditor({ ...latest, memory: editor.memory });
                    setLatest(undefined);
                    setSaveError('');
                  }}
                >
                  {interfaceCopy('基于最新版本继续编辑')}
                </ControlButton>
              </section>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </section>
  );
}
