import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiQuery, apiRequest } from '@tlaic/shared/api';
import { DocumentNavigationGuard } from '../../shared/agent/DocumentNavigationGuard';
import { FilePreviewDialog } from './FilePreviewDialog';
import { invokeOffice } from '../../shared/api/office';
import { downloadAgentAttachment } from '../../shared/api/agentAttachments';
import { FileEntryArtwork, readFileDirectory, type FileEntry, type FileList } from './FileEntries';
import {
  FileSystemExplorer,
  type FileSystemItem,
  type FileSystemOperation
} from './FileSystemExplorer';

type Item = FileSystemItem & { entry: FileEntry };
export function PersonalFilesBrowser({
  compact = false,
  onLocationChange
}: {
  compact?: boolean;
  onLocationChange?: (href: string) => void;
}) {
  const [routeParams, setRouteParams] = useSearchParams();
  const [localParams, setLocalParams] = useState(new URLSearchParams());
  const params = compact ? localParams : routeParams;
  const setParams = (next: URLSearchParams) =>
    compact ? setLocalParams(next) : setRouteParams(next);
  const folderId = params.get('folderId') ?? '';
  const fileId = params.get('fileId') ?? '';
  const fileKind = params.get('fileKind') ?? '';
  const layout = params.get('layout') === 'list' ? 'list' : 'grid';
  const [offset, setOffset] = useState(0);
  const [directory, setDirectory] = useState<FileList>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [opened, setOpened] = useState<FileEntry>();
  const guard = useRef<(() => boolean) | undefined>(undefined);
  const registerCloseGuard = useCallback((value: (() => boolean) | undefined) => {
    guard.current = value;
  }, []);
  const canLeave = useCallback(() => guard.current?.() ?? true, []);
  useEffect(() => {
    onLocationChange?.(`/files?${params}`);
  }, [params, onLocationChange]);
  useEffect(() => {
    setOffset(0);
    setDirectory(undefined);
    setLoading(true);
  }, [folderId]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void readFileDirectory(folderId, offset, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted)
          setDirectory((current) =>
            offset && current ? { ...data, data: [...current.data, ...data.data] } : data
          );
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : '文件列表暂时无法加载');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [folderId, offset, revision]);
  useEffect(() => {
    setOpened(undefined);
    if (!fileId || (fileKind !== 'attachment' && fileKind !== 'document')) return;
    const controller = new AbortController();
    void apiQuery<FileEntry>('/api/v1/files/entry', {
      query: { kind: fileKind, id: fileId },
      signal: controller.signal
    })
      .then((value) => {
        if (!controller.signal.aborted) setOpened(value);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : '文件无法打开');
      });
    return () => controller.abort();
  }, [fileId, fileKind, revision]);
  function navigate(id: string) {
    if (!canLeave()) return;
    const next = new URLSearchParams(params);
    next.delete('fileId');
    next.delete('fileKind');
    if (id) next.set('folderId', id);
    else next.delete('folderId');
    setParams(next);
    if (id !== folderId) {
      setDirectory(undefined);
      setOffset(0);
      setLoading(true);
    }
  }
  function open(item: Item) {
    if (item.entry.kind === 'folder') {
      navigate(item.entry.id);
      return;
    }
    const next = new URLSearchParams(params);
    next.set('fileId', item.entry.id);
    next.set('fileKind', item.entry.kind);
    setParams(next);
  }
  function refresh() {
    setOffset(0);
    setRevision((value) => value + 1);
  }
  async function operate(operation: FileSystemOperation<Item>) {
    await apiRequest('/api/v1/files/operations', {
      body: {
        action: operation.action,
        name: operation.name,
        parentId: folderId || null,
        ...(operation.item
          ? { source: { kind: operation.item.entry.kind, id: operation.item.entry.id } }
          : {})
      }
    });
  }
  async function download(entry: FileEntry) {
    if (entry.kind === 'document') {
      const result = await invokeOffice('export', { documentId: entry.id });
      if (!result.attachmentId) throw new Error('文件导出失败');
      await downloadAgentAttachment(result.attachmentId, entry.name);
    } else await downloadAgentAttachment(entry.id, entry.name);
  }
  const items: Item[] = (directory?.data ?? []).map((entry) => ({
    id: `${entry.kind}:${entry.id}`,
    name: entry.name,
    folder: entry.kind === 'folder',
    entry,
    icon: <FileEntryArtwork entry={entry} />,
    modified: new Date(entry.updatedAt).toLocaleDateString(),
    type: entry.kind === 'document' ? '文档' : '附件',
    size: formatFileSize(entry.sizeBytes)
  }));
  return (
    <>
      <DocumentNavigationGuard active={Boolean(opened)} canLeave={canLeave} />
      <FileSystemExplorer
        label="我的文件"
        compact={compact}
        items={items}
        path={directory?.ancestors ?? []}
        onNavigate={(id) => navigate(id.startsWith('file:') ? folderId : id)}
        onOpen={open}
        onRefresh={refresh}
        onOperation={directory?.directoriesReady ? operate : undefined}
        onDownload={(item) => download(item.entry)}
        layout={layout}
        onLayoutChange={(value) => {
          const next = new URLSearchParams(params);
          next.set('layout', value);
          setParams(next);
        }}
        loading={loading}
        error={error}
        footer={
          directory?.hasMore && (
            <button
              type="button"
              disabled={loading}
              onClick={() => setOffset((value) => value + 100)}
            >
              加载更多
            </button>
          )
        }
      ></FileSystemExplorer>
      {opened && (
        <FilePreviewDialog
          key={`${opened.kind}:${opened.id}`}
          entry={opened}
          onClose={() => navigate(folderId)}
          registerCloseGuard={registerCloseGuard}
        />
      )}
    </>
  );
}
function formatFileSize(bytes: number) {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
