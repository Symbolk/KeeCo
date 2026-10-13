import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectFileView } from '@keeco/contracts';
import type { OnMount } from '@keeco/components/advanced/CodeEditor';
import { App } from '@keeco/components/basic';
import { Button } from '@keeco/components/basic/Controls';
import { Save, Undo2, Redo2, RefreshCw, Eye, Code } from 'lucide-react';
import { FileTabActions } from '../../shared/agent/FileTabActions';
import { ApiError } from '../../shared/api/errors';
import { useEditorDraft } from '../../shared/agent/editorDraftStorage';
import { useFileEditingState } from '../../shared/agent/FileEditingState';
import { writeProjectFile } from '../session/projectApi';
import { readProjectFileContent } from './projectFileContent';
import { FileTextPreview, filePreviewKind } from './FileVisualPreview';
import '../../shared/agent/OfficeSourceEditor.css';
import './WorkspaceFiles.css';

export type RegisterFileGuard = (key: string, guard?: () => boolean | Promise<boolean>) => void;
const OfficeCodeEditor = lazy(() =>
  import('../../shared/agent/OfficeCodeEditor').then((module) => ({
    default: module.OfficeCodeEditor
  }))
);

export function ProjectFileEditor({
  projectId,
  path,
  tabKey,
  actionsContainer,
  registerGuard
}: {
  projectId: string;
  path: string;
  tabKey: string;
  actionsContainer: HTMLElement | null;
  registerGuard: RegisterFileGuard;
}) {
  const { modal } = App.useApp();
  const { store, error: recoveryError } = useEditorDraft<{
    file: ProjectFileView;
    saved: string;
    text: string;
  }>();
  const resource = `project-file:${projectId}:${path}`;
  const recoveryReady = useRef(false);
  const recoveryOwner = useRef({ store, resource });
  const [recovered, setRecovered] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [file, setFile] = useState<ProjectFileView>();
  const [saved, setSaved] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [preview, setPreview] = useState(false);
  const editor = useRef<Parameters<OnMount>[0] | null>(null);
  const dirty = Boolean(file) && text !== saved;
  useFileEditingState(dirty || busy);
  const current = useRef({ dirty, busy, file, saved, text });
  current.current = { dirty, busy, file, saved, text };
  const persist = useCallback(() => {
    const value = current.current;
    if (
      !recoveryReady.current ||
      recoveryOwner.current.store !== store ||
      recoveryOwner.current.resource !== resource ||
      !value.file
    )
      return false;
    return store.write(
      resource,
      value.text !== value.saved
        ? { file: value.file, saved: value.saved, text: value.text }
        : undefined
    );
  }, [store, resource]);
  useEffect(() => {
    persist();
  }, [persist, text, saved, file]);
  const canLeave = useCallback(async () => {
    if (current.current.busy) return false;
    if (!current.current.dirty) return true;
    if (store.enabled && persist()) return true;
    return Boolean(
      await modal.confirm({
        title: '放弃未保存的文件修改？',
        content: `${path} 的修改尚未保存，放弃后无法恢复。`,
        okText: '放弃修改',
        cancelText: '继续编辑',
        okButtonProps: { danger: true }
      })
    );
  }, [modal, path, store, persist]);
  useEffect(() => {
    registerGuard(tabKey, canLeave);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      persist();
      if (current.current.dirty || current.current.busy) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      registerGuard(tabKey);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [tabKey, registerGuard, canLeave, persist]);
  useEffect(() => {
    let active = true;
    recoveryReady.current = false;
    setRecovered(false);
    setConflict(false);
    setFile(undefined);
    setError('');
    setNote('');
    void readProjectFileContent(projectId, path)
      .then((result) => {
        if (!active) return;
        if (result.formatClass === 'binary') {
          setNote(result.note);
          return;
        }
        const draft = store.read(resource);
        if (
          draft &&
          (typeof draft.text !== 'string' ||
            typeof draft.saved !== 'string' ||
            !draft.file ||
            draft.file.path !== path)
        )
          throw new Error('本地草稿无法读取，恢复记录已保留。');
        if (draft && draft.text !== result.text) {
          setFile(draft.file);
          setText(draft.text);
          setSaved(draft.saved);
          setRecovered(true);
          if (result.file.version !== draft.file.version || result.text !== draft.saved) {
            setConflict(true);
            setError(
              '已恢复未保存草稿，但服务器内容已有更新。草稿和原始版本均已保留，请核对后继续。'
            );
          }
        } else {
          setFile(result.file);
          setText(result.text);
          setSaved(result.text);
          if (draft) store.write(resource);
        }
        recoveryOwner.current = { store, resource };
        recoveryReady.current = true;
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : '文件读取失败');
      });
    return () => {
      active = false;
    };
  }, [projectId, path, reload, resource, store]);
  async function save() {
    if (!file || !current.current.dirty || current.current.busy || conflict) return;
    const submitted = text;
    current.current.busy = true;
    setBusy(true);
    setError('');
    try {
      const result = await writeProjectFile(projectId, path, submitted, file.version);
      setFile(result.file);
      setSaved(submitted);
      current.current = { ...current.current, file: result.file, saved: submitted };
      persist();
      window.dispatchEvent(new CustomEvent('keeco-project-files-changed', { detail: projectId }));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) setConflict(true);
      persist();
      setError(`${cause instanceof Error ? cause.message : '保存失败'}；本地草稿已保留。`);
    } finally {
      current.current.busy = false;
      setBusy(false);
    }
  }
  const saveRef = useRef(save);
  saveRef.current = save;
  const kind = filePreviewKind(path);
  const canRender = ['html', 'markdown', 'table'].includes(kind);
  return (
    <div
      className="workspace-file-editor"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          void saveRef.current();
        }
      }}
    >
      <FileTabActions
        container={actionsContainer}
        more={
          <>
            {file && canRender && (
              <Button
                htmlType="button"
                aria-label={preview ? '编辑源文件' : '渲染文件'}
                title={preview ? '编辑源文件' : '渲染文件'}
                onClick={() => setPreview((value) => !value)}
              >
                {preview ? <Code size={16} /> : <Eye size={16} />}
              </Button>
            )}
            <Button
              htmlType="button"
              aria-label="重新读取文件"
              title="重新读取文件"
              disabled={busy}
              onClick={async () => {
                if (
                  !dirty ||
                  (await modal.confirm({
                    title: '放弃未保存的修改并重新读取文件？',
                    okText: '放弃修改',
                    cancelText: '继续编辑'
                  }))
                ) {
                  if (store.enabled && !store.write(resource)) return;
                  setReload((value) => value + 1);
                }
              }}
            >
              <RefreshCw size={16} />
            </Button>
          </>
        }
      >
        {file && (
          <>
            <Button
              htmlType="button"
              aria-label="撤销"
              title="撤销"
              disabled={!file || busy || preview}
              onClick={() => {
                editor.current?.trigger('workbench', 'undo', null);
                editor.current?.focus();
              }}
            >
              <Undo2 size={16} />
            </Button>
            <Button
              htmlType="button"
              aria-label="重做"
              title="重做"
              disabled={!file || busy || preview}
              onClick={() => {
                editor.current?.trigger('workbench', 'redo', null);
                editor.current?.focus();
              }}
            >
              <Redo2 size={16} />
            </Button>
            <Button
              htmlType="button"
              className="office-source-save"
              type="primary"
              aria-label="保存"
              title="保存 ⌘/Ctrl+S"
              disabled={!dirty || busy || conflict}
              onClick={() => void save()}
            >
              <Save size={16} />
            </Button>
          </>
        )}
      </FileTabActions>
      {(error || recoveryError) && (
        <p className="workspace-file-error" role="alert">
          {recoveryError || error}
        </p>
      )}
      {conflict && (
        <Button
          onClick={async () => {
            try {
              const latest = await readProjectFileContent(projectId, path);
              if (latest.formatClass === 'binary')
                throw new Error('服务器文件已变为二进制，草稿已保留。');
              if (
                !(await modal.confirm({
                  title: '以当前草稿继续编辑？',
                  content: '下次保存将用草稿替换服务器当前内容，请确认已核对差异。',
                  okText: '保留草稿继续',
                  cancelText: '返回核对'
                }))
              )
                return;
              setFile(latest.file);
              setSaved(latest.text);
              setConflict(false);
              setError('已保留草稿，请核对内容后保存。');
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : '读取失败，草稿已保留。');
            }
          }}
        >
          保留草稿并继续编辑
        </Button>
      )}
      {recovered && !error && !recoveryError && <p role="status">已恢复未保存草稿</p>}
      {note ? (
        <p className="workspace-file-notice">{note}</p>
      ) : file ? (
        <>
          <div className="workspace-file-editor-body" hidden={preview}>
            <Suspense fallback={<span role="status">正在载入编辑器…</span>}>
              <OfficeCodeEditor
                key={reload}
                modelKey={tabKey}
                version={file.version}
                windowStart={0}
                name={path}
                value={text}
                readOnly={busy}
                onChange={(value) => {
                  current.current.text = value;
                  setText(value);
                  persist();
                }}
                onSelection={() => {}}
                onMount={(instance) => {
                  editor.current = instance;
                }}
              />
            </Suspense>
          </div>
          {preview && <FileTextPreview name={path} kind={kind} text={text} />}
        </>
      ) : (
        !error && <p role="status">正在读取文件…</p>
      )}
      <span className="office-source-save-status" role="status">
        {busy ? '正在保存' : dirty ? '未保存' : file ? '已保存' : ''}
      </span>
    </div>
  );
}
