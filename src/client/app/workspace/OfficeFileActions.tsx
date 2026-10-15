import { useEffect, useRef, useState } from 'react';
import { Alert, Input, Modal, Radio, Select } from '@keeco/components/basic';
import { ApiError, apiQuery, apiRequest, createClientIdempotencyKey } from '@keeco/shared/api';
import type { FileEntry } from './FileEntries';

export const officeNewFileTypes = [
  { extension: 'docx', label: 'Word 文档' },
  { extension: 'xlsx', label: 'Excel 工作簿' },
  { extension: 'pptx', label: 'PowerPoint 演示文稿' },
  { extension: 'md', label: 'Markdown' },
  { extension: 'txt', label: '文本文件' }
] as const;
export type OfficeNewFileType = (typeof officeNewFileTypes)[number]['extension'];

type CommonProps = {
  parentId: string | null;
  onCreated: (entry: FileEntry) => void | Promise<void>;
  onClose: () => void;
};

export function OfficeCreateFileDialog({
  type,
  parentId,
  onCreated,
  onClose
}: CommonProps & { type?: OfficeNewFileType }) {
  const [extension, setExtension] = useState<OfficeNewFileType>(type ?? 'docx');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const created = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!type) return;
    setExtension(type);
    setName(`新建${officeNewFileTypes.find((value) => value.extension === type)!.label}.${type}`);
    setError('');
    created.current = undefined;
  }, [type]);
  async function create() {
    if (busy) return;
    if (
      !name.trim() ||
      /[/\\]/.test(name) || [...name].some(character => character.charCodeAt(0) < 32) ||
      !officeNewFileTypes.some((value) => name.trim().toLowerCase().endsWith(`.${value.extension}`))
    ) {
      setError('请输入有效名称，并使用 .docx、.xlsx、.pptx、.md 或 .txt 扩展名');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (!created.current) {
        const result = await apiRequest<{ id: string }>('/api/v1/files/operations', {
          body: { action: 'create-file', parentId, name: name.trim() }
        });
        created.current = result.id;
      }
      const entry = await apiQuery<FileEntry>('/api/v1/files/entry', {
        query: { kind: 'document', id: created.current }
      });
      await onCreated(entry);
      onClose();
    } catch (reason) {
      setError(
        created.current
          ? '文件已创建，暂时无法打开。重试只会打开已有文件。'
          : reason instanceof Error
            ? reason.message
            : '创建失败，请重试'
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={Boolean(type)}
      overlaySize="compact"
      title="新建空白文件"
      okText={created.current ? '重试打开' : '创建'}
      okButtonProps={{ 'aria-label': created.current ? '重试打开' : '创建' }}
      confirmLoading={busy}
      cancelText="取消"
      onCancel={() => !busy && onClose()}
      onOk={() => void create()}
    >
      <Select
        aria-label="文件类型"
        value={extension}
        disabled={busy || Boolean(created.current)}
        options={officeNewFileTypes.map((value) => ({
          value: value.extension,
          label: `${value.label} (.${value.extension})`
        }))}
        onChange={(value: OfficeNewFileType) => {
          setExtension(value);
          setName((current) => `${current.replace(/\.[^.]*$/, '')}.${value}`);
        }}
      />
      <Input
        autoFocus
        aria-label="名称"
        value={name}
        maxLength={255}
        disabled={busy || Boolean(created.current)}
        onChange={(event) => {
          const value = event.target.value;
          setName(value);
          const match = officeNewFileTypes.find((type) =>
            value.trim().toLowerCase().endsWith(`.${type.extension}`)
          );
          if (match) setExtension(match.extension);
        }}
      />
      <p>创建空白文件后即可编辑，无需配置模型。</p>
      {error && <Alert type="error" showIcon title={error} />}
    </Modal>
  );
}

type Collision = {
  id: string;
  kind: 'document' | 'attachment' | 'folder';
  name: string;
  version?: number;
  digest?: string;
  format?: string;
};
function importCollisions(reason: unknown): Collision[] {
  if (!(reason instanceof ApiError) || reason.status !== 409) return [];
  const value = reason.body as { error?: { details?: { collisions?: unknown } } };
  const collisions = value?.error?.details?.collisions;
  if (!Array.isArray(collisions)) return [];
  return collisions.filter(
    (entry): entry is Collision =>
      typeof entry?.id === 'string' &&
      typeof entry?.name === 'string' &&
      ['document', 'attachment', 'folder'].includes(entry.kind)
  );
}

export function OfficeImportFileDialog({
  file,
  parentId,
  onCreated,
  onClose
}: CommonProps & { file?: File }) {
  const [mode, setMode] = useState<'check' | 'keep-both' | 'replace'>('check');
  const [collisions, setCollisions] = useState<Collision[]>([]);
  const [targetId, setTargetId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const requestKey = useRef('');
  const committed = useRef<string | undefined>(undefined);
  const controller = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    setMode('check');
    setCollisions([]);
    setTargetId('');
    setError('');
    setBusy(false);
    if (!file) {
      requestKey.current = '';
      committed.current = undefined;
      return;
    }
    requestKey.current = createClientIdempotencyKey('office-file-import');
    committed.current = undefined;
    return () => controller.current?.abort();
  }, [file, parentId]);
  const targets = collisions.filter(
    (entry) => entry.kind === 'document' && entry.version && entry.digest
  );
  const cancel = () => {
    controller.current?.abort();
    onClose();
  };
  async function submit() {
    if (!file || busy) return;
    const target = targets.find((entry) => entry.id === targetId);
    if (mode === 'replace' && !target) {
      setError('请选择要更新的同名文档');
      return;
    }
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    try {
      if (!committed.current) {
        const form = new FormData();
        form.append('file', file, file.name);
        form.append('mode', mode);
        if (parentId) form.append('parentId', parentId);
        if (mode === 'replace' && target) {
          form.append('targetId', target.id);
          form.append('baseVersion', String(target.version));
          form.append('baseDigest', target.digest!);
        }
        const result = await apiRequest<{ id: string }>('/api/v1/files/import', {
          rawBody: form,
          headers: { 'Idempotency-Key': requestKey.current },
          signal: abort.signal
        });
        if (abort.signal.aborted) return;
        committed.current = result.id;
      }
      const entry = await apiQuery<FileEntry>('/api/v1/files/entry', {
        query: { kind: 'document', id: committed.current },
        signal: abort.signal
      });
      if (abort.signal.aborted) return;
      if (typeof entry.version === 'number') window.dispatchEvent(new CustomEvent('office-document-updated', { detail: { documentId: entry.id, version: entry.version } }));
      await onCreated(entry);
      onClose();
    } catch (reason) {
      if (abort.signal.aborted) return;
      const next = importCollisions(reason);
      if (next.length) {
        setCollisions(next);
        setMode('keep-both');
        setTargetId(next.find((entry) => entry.kind === 'document')?.id ?? '');
        requestKey.current = createClientIdempotencyKey('office-file-import');
      }
      setError(
        committed.current
          ? '文件已导入，暂时无法打开。重试只会打开已有文件。'
          : reason instanceof Error
            ? reason.message
            : '导入失败，请重试'
      );
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  return (
    <Modal
      open={Boolean(file)}
      overlaySize="standard"
      title="打开本地文件"
      okText={committed.current ? '重试打开' : mode === 'replace' ? '更新文件' : '导入'}
      okButtonProps={{
        'aria-label': committed.current ? '重试打开' : mode === 'replace' ? '更新文件' : '导入'
      }}
      cancelText={busy ? '取消导入' : '取消'}
      cancelButtonProps={{ onClick: cancel }}
      confirmLoading={busy}
      onCancel={cancel}
      onOk={() => void submit()}
    >
      <p>{file?.name}</p>
      <p>
        支持 Word、Excel、PowerPoint、PDF、Markdown 和文本，最大 20 MiB。导入保留原始文件内容；PDF
        以只读方式打开。
      </p>
      {collisions.length > 0 && (
        <>
          <Radio.Group
            aria-label="同名文件处理"
            value={mode}
            disabled={busy || Boolean(committed.current)}
            options={[
              { value: 'keep-both', label: '保留两份，自动命名新文件' },
              { value: 'replace', label: '更新指定文档，保留旧版本', disabled: !targets.length }
            ]}
            onChange={(event) => {
              setMode(event.target.value);
              requestKey.current = createClientIdempotencyKey('office-file-import');
            }}
          />
          {mode === 'replace' && (
            <Select
              aria-label="要更新的文档"
              value={targetId || undefined}
              disabled={busy || Boolean(committed.current)}
              options={targets.map((entry) => ({
                value: entry.id,
                label: `${entry.name} · v${entry.version} · ${entry.id}`
              }))}
              onChange={(id: string) => {
                setTargetId(id);
                requestKey.current = createClientIdempotencyKey('office-file-import');
              }}
            />
          )}
          {mode === 'replace' && (
            <p>确认后导入内容成为新版本。原有文档 ID 和历史保留；已有未保存草稿需要另行核对。</p>
          )}
        </>
      )}
      {error && <Alert type={collisions.length ? 'warning' : 'error'} showIcon title={error} />}
    </Modal>
  );
}
