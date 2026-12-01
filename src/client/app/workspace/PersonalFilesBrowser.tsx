import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Select } from '@keeco/components/basic';
import { useCatalogClipboard } from './FileCatalogClipboard';
import { FilePreviewContent } from './FilePreviewContent';
import { MaterialDetailHeader } from './MaterialsCatalog';
import { NewDocumentButton } from '@keeco/plugins/documents/client/NewDocumentButton';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { apiQuery } from '@keeco/shared/api';
import { FILE_CATALOG_CHANGED, useFileCatalogOperation } from './fileCatalogOperations';
import { DocumentNavigationGuard } from '@keeco/plugins/documents/client/DocumentNavigationGuard';
import { FilePreviewDialog } from './FilePreviewDialog';
import { useFileOpen } from '../../shared/pluginUI/fileNavigation';
import { downloadFileEntry } from '@keeco/plugins/documents/client/FileDownloadButton';
import { FileEntryArtwork, readFileDirectory, type FileEntry, type FileList } from './FileEntries';
import type { PersonalFilesView } from './useWorkspaceTabs';
import {
  FileSystemExplorer,
  type FileSystemItem,
  type FileSystemOperation
} from './FileSystemExplorer';
import { useAuth } from '@keeco/shared/auth';

import { MaterialPreviewLayout } from '../../components/advanced/resourceDocument/MaterialPreviewLayout';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { catalogFileKey, groupMaterialFiles, type MaterialFileListing } from './materialFiles';
import {
  resultListing,
  ResultPreview,
  useSessionDeliveries,
  type Result
} from './SessionDeliveries';

type Item = FileSystemItem &
  MaterialFileListing & { entry?: FileEntry; delivery?: Result; bytes?: number };
export function PersonalFilesBrowser({
  compact = false,
  onLocationChange,
  compactView,
  onCompactViewChange,
  treePreview,
  onDismissTreePreview
}: {
  treePreview?: { entry: FileEntry; path: string } | undefined;
  onDismissTreePreview?: () => void;
  compact?: boolean;
  onLocationChange?: (href: string) => void;
  compactView?: PersonalFilesView;
  onCompactViewChange?: (view: Partial<PersonalFilesView>) => void;
}) {
  useInterfaceLanguage();
  const { user } = useAuth();
  const go = useNavigate();
  const location = useLocation();
  const openInWorkspace = useFileOpen();
  const catalogOperation = useFileCatalogOperation();
  const [clipboard, setClipboard] = useCatalogClipboard();
  const [routeParams, setRouteParams] = useSearchParams();
  const [localParams, setLocalParams] = useState(new URLSearchParams());
  const params = useMemo(() => {
    if (!compact) return routeParams;
    if (!compactView) return localParams;
    const next = new URLSearchParams(localParams);
    if (compactView.folderId) next.set('folderId', compactView.folderId);
    else next.delete('folderId');
    next.set('layout', compactView.layout);
    return next;
  }, [compact, compactView, localParams, routeParams]);
  const setParams = (next: URLSearchParams) => {
    if (!compact) setRouteParams(next);
    else {
      setLocalParams(next);
      // Change only the acted-on field so rapid navigation and view changes compose.
      const change: Partial<PersonalFilesView> = {};
      if (next.get('folderId') !== params.get('folderId'))
        change.folderId = next.get('folderId') ?? '';
      if (next.get('layout') !== params.get('layout'))
        change.layout = next.get('layout') === 'list' ? 'list' : 'grid';
      if (Object.keys(change).length) onCompactViewChange?.(change);
    }
  };
  const type =
    params.get('type') === 'document'
      ? 'document'
      : params.get('type') === 'attachment'
        ? 'attachment'
        : 'all';
  const folderId = params.get('folderId') ?? '';
  const deliveries = useSessionDeliveries(!folderId);
  const [deliveryId, setDeliveryId] = useState<string>();
  const fileId = params.get('fileId') ?? '';
  const fileKind = params.get('fileKind') ?? '';
  const keyword = params.get('q') ?? '';
  const layout =
    params.get('layout') === 'grid' || (compact && params.get('layout') !== 'list')
      ? 'grid'
      : 'list';
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<'modified' | 'name' | 'size'>('modified');
  const [directory, setDirectory] = useState<FileList>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const changed = () => {
      setOffset(0);
      setRevision((value) => value + 1);
    };
    window.addEventListener(FILE_CATALOG_CHANGED, changed);
    return () => window.removeEventListener(FILE_CATALOG_CHANGED, changed);
  }, []);
  const [opened, setOpened] = useState<FileEntry>();
  const [quickPreview, setQuickPreview] = useState<FileEntry>();
  const guard = useRef<(() => boolean | Promise<boolean>) | undefined>(undefined);
  const registerCloseGuard = useCallback(
    (value: (() => boolean | Promise<boolean>) | undefined) => {
      guard.current = value;
    },
    []
  );
  const canLeave = useCallback(() => guard.current?.() ?? true, []);
  useEffect(() => {
    onLocationChange?.(`/files?${params}`);
  }, [params, onLocationChange]);
  useEffect(() => {
    setOffset(0);
    setDirectory(undefined);
    setLoading(true);
  }, [folderId, type, keyword]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void readFileDirectory(folderId, offset, controller.signal, type, keyword)
      .then((data) => {
        if (!controller.signal.aborted)
          setDirectory((current) =>
            offset && current ? { ...data, data: [...current.data, ...data.data] } : data
          );
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setDirectory(undefined);
        setError(reason instanceof Error ? reason.message : interfaceCopy('文件列表暂时无法加载'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [folderId, offset, revision, type, keyword]);
  useEffect(() => {
    setOpened(undefined);
    if (!fileId || (fileKind !== 'attachment' && fileKind !== 'document')) return;
    const controller = new AbortController();
    void apiQuery<FileEntry>('/api/v1/files/entry', {
      query: { kind: fileKind, id: fileId },
      signal: controller.signal
    })
      .then((value) => {
        if (!controller.signal.aborted) {
          if (openInWorkspace) {
            openInWorkspace(value);
            const consumeLink = (current: URLSearchParams) => {
              const next = new URLSearchParams(current);
              next.delete('fileId');
              next.delete('fileKind');
              return next;
            };
            if (compact) setLocalParams(consumeLink);
            else setRouteParams(consumeLink, { replace: true });
          } else setOpened(value);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : interfaceCopy('文件无法打开'));
      });
    return () => controller.abort();
  }, [fileId, fileKind, revision, openInWorkspace, compact, setRouteParams]);
  async function navigate(id: string) {
    if (!(await canLeave())) return;
    setDeliveryId(undefined);
    setQuickPreview(undefined);
    const next = new URLSearchParams(params);
    next.delete('fileId');
    next.delete('fileKind');
    next.delete('q');
    if (!compact) next.set('section', 'self');
    if (id) next.set('folderId', id);
    else next.delete('folderId');
    setParams(next);
    if (id !== folderId) {
      setDirectory(undefined);
      setOffset(0);
      setLoading(true);
    }
  }
  async function open(item: Item) {
    onDismissTreePreview?.();
    setQuickPreview(undefined);
    if (item.delivery) {
      if (await canLeave()) setDeliveryId(item.id);
      return;
    }
    if (!item.entry) return;
    setDeliveryId(undefined);
    if (item.entry.kind === 'folder') {
      navigate(item.entry.id);
      return;
    }
    if (!(await canLeave())) return;
    if (openInWorkspace) {
      openInWorkspace(
        folderId && item.entry.parentId === undefined
          ? { ...item.entry, parentId: folderId }
          : item.entry
      );
      return;
    }
    const next = new URLSearchParams(params);
    next.set('fileId', item.entry.id);
    next.set('fileKind', item.entry.kind);
    setParams(next);
  }
  function refresh() {
    if (deliveries.isEnabled) void deliveries.refetch();
    setOffset(0);
    setRevision((value) => value + 1);
  }
  async function operate(operation: FileSystemOperation<Item>) {
    return catalogOperation(
      operation.action,
      operation.item?.entry,
      folderId || null,
      operation.name
    );
  }
  const catalogRow = (entry: FileEntry): Item => ({
    id: catalogFileKey(entry),
    access: 'current',
    versionRef: entry.version ? 'v' + entry.version : undefined,
    date: entry.updatedAt,
    bytes: entry.sizeBytes,
    name: entry.name,
    folder: entry.kind === 'folder',
    entry,
    icon: <FileEntryArtwork entry={entry} size={layout === 'grid' ? 48 : 24} />,
    source: interfaceCopy('会话产物'),
    modified: entry.updatedAt ? formatMaterialTime(entry.updatedAt) : '—',
    type:
      entry.kind === 'folder'
        ? interfaceCopy('文件夹')
        : interfaceCopy(fileTypeName(entry.name, entry.kind)),
    size:
      entry.kind === 'folder' || entry.sizeBytes === undefined
        ? '—'
        : formatFileSize(entry.sizeBytes)
  });
  const catalogRows = (directory?.data ?? []).map(catalogRow);
  const term = keyword.trim().toLocaleLowerCase();
  const deliveredRows: Item[] = [];
  if (deliveries.isEnabled && !deliveries.isError) {
    for (const page of deliveries.data?.pages ?? []) {
      for (const result of page.results) {
        const kind = result.id.startsWith('document:') ? 'document' : 'attachment';
        if (type !== 'all' && type !== kind) continue;
        const bytes = result.description?.contentLength;
        deliveredRows.push({
          ...resultListing(result),
          delivery: result,
          previewOnly: true,
          bytes,
          icon: (
            <FileTypeIcon
              name={result.name}
              mediaType={result.description?.mediaType}
              size={layout === 'grid' ? 48 : 24}
            />
          ),
          type: interfaceCopy(fileTypeName(result.name, kind)),
          modified: formatMaterialTime(result.linkedAt),
          size: bytes === undefined ? '—' : formatFileSize(bytes)
        });
      }
    }
  }
  const items = groupMaterialFiles([...catalogRows, ...deliveredRows])
    .filter(
      (row) => row.entry || [row.name, row.source].some((v) => v.toLocaleLowerCase().includes(term))
    )
    .sort((a, b) => {
      if (Boolean(a.folder) !== Boolean(b.folder)) return a.folder ? -1 : 1;
      if (sort === 'name') return a.name.localeCompare(b.name, 'zh-Hans-CN');
      if (sort === 'size') return (b.bytes ?? 0) - (a.bytes ?? 0);
      return (b.date ?? '').localeCompare(a.date ?? '');
    });
  const previewEntry =
    treePreview?.entry ??
    items.find(
      (item) =>
        item.entry && quickPreview && catalogFileKey(item.entry) === catalogFileKey(quickPreview)
    )?.entry;
  const closePreview = () => {
    onDismissTreePreview?.();
    setDeliveryId(undefined);
    setQuickPreview(undefined);
  };
  const activeDelivery = items.find((item) => item.id === deliveryId)?.delivery;
  const title = interfaceCopy(type === 'document' ? '文档' : '会话产物');
  const canCreate = Boolean(directory?.access?.manage) && type !== 'attachment';
  const typeFilter = (
    <Select
      className={compact ? undefined : 'materials-files-type'}
      aria-label={interfaceCopy('文件类型')}
      value={type}
      options={[
        { value: 'all', label: interfaceCopy('全部类型') },
        { value: 'document', label: interfaceCopy('文档') },
        { value: 'attachment', label: interfaceCopy('附件') }
      ]}
      onChange={(value) => {
        const next = new URLSearchParams(params);
        if (value === 'all') next.delete('type');
        else next.set('type', value);
        setDirectory(undefined);
        setOffset(0);
        setLoading(true);
        setParams(next);
      }}
    />
  );
  const sortFilter = (
    <Select
      className={compact ? undefined : 'materials-files-sort'}
      aria-label={interfaceCopy('排序方式')}
      value={sort}
      options={[
        { value: 'modified', label: interfaceCopy('修改时间') },
        { value: 'name', label: interfaceCopy('名称') },
        { value: 'size', label: interfaceCopy('大小') }
      ]}
      onChange={setSort}
    />
  );
  const create = canCreate ? (
    <NewDocumentButton
      folderLabel={[
        interfaceCopy('会话产物'),
        ...(directory?.ancestors ?? []).map((folder) => folder.name)
      ].join(' / ')}
      placeInFolder={
        folderId
          ? async (entry) => {
              if (!(await catalogOperation('move', entry, folderId)))
                throw new Error(interfaceCopy('移动失败'));
              return { ...entry, parentId: folderId };
            }
          : undefined
      }
      onOpen={async (entry) => {
        if (!(await canLeave())) return false;
        refresh();
        if (openInWorkspace) return openInWorkspace(entry);
        setOpened(entry);
        return true;
      }}
    />
  ) : null;
  const filtered = Boolean(keyword || type !== 'all');
  function clearFilters() {
    const next = new URLSearchParams(params);
    next.delete('q');
    next.delete('type');
    setParams(next);
  }
  const explorer = (
    <FileSystemExplorer
      label={title}
      browse={!compact}
      columns={['source', 'modified', 'size']}
      columnLabels={{ modified: interfaceCopy('最近更新') }}
      centerEmpty={!compact}
      emptyText={interfaceCopy(
        filtered ? '没有匹配的文件' : folderId ? '此文件夹为空' : '会话中生成的文件会显示在这里。'
      )}
      emptyActions={
        filtered ? (
          <ControlButton onClick={clearFilters}>{interfaceCopy('清除筛选')}</ControlButton>
        ) : (
          create
        )
      }
      toolbar={
        compact ? (
          <>
            {typeFilter}
            {create}
          </>
        ) : (
          <>
            {typeFilter}
            {sortFilter}
            {create}
          </>
        )
      }
      compact={compact}
      items={items}
      clipboardState={[
        clipboard && { cut: clipboard.cut, items: clipboard.items.map(catalogRow) },
        (update) =>
          setClipboard((previous) => {
            const next =
              typeof update === 'function'
                ? update(previous && { cut: previous.cut, items: previous.items.map(catalogRow) })
                : update;
            return (
              next && {
                cut: next.cut,
                items: next.items.flatMap((item) => (item.entry ? [item.entry] : []))
              }
            );
          })
      ]}
      path={directory?.ancestors ?? []}
      onNavigate={(id) => navigate(id.startsWith('file:') ? folderId : id)}
      onOpen={open}
      onPreview={(item) => {
        onDismissTreePreview?.();
        if (item.delivery) void open(item);
        else if (item.entry && item.entry.kind !== 'folder') {
          setDeliveryId(undefined);
          setQuickPreview(item.entry);
        }
      }}
      onRefresh={refresh}
      onOperation={
        directory?.directoriesReady && directory.access?.manage !== false ? operate : undefined
      }
      onDraft={
        !compact
          ? (selected) =>
              go('/files?section=templates', {
                state: {
                  materialsReturn: location.pathname + location.search,
                  draftSourceOwner: user?.id,
                  draftSources: selected.flatMap(({ entry }) =>
                    entry
                      ? [
                          {
                            id: entry.id,
                            kind: entry.kind,
                            name: entry.name,
                            mediaType: entry.mediaType,
                            version: entry.version
                          }
                        ]
                      : []
                  )
                }
              })
          : undefined
      }
      onDownload={(item) => item.entry && downloadFileEntry(item.entry)}
      layout={layout}
      onLayoutChange={(value) => {
        const next = new URLSearchParams(params);
        next.set('layout', value);
        setParams(next);
      }}
      loading={loading || (deliveries.isEnabled && deliveries.isLoading)}
      error={error}
      errorAction={<ControlButton onClick={refresh}>{interfaceCopy('重试')}</ControlButton>}
      directorySearch={{
        value: keyword,
        change: (value) => {
          const next = new URLSearchParams(params);
          if (value) next.set('q', value);
          else next.delete('q');
          setOffset(0);
          if (compact) setParams(next);
          else setRouteParams(next, { replace: true });
        }
      }}
      footer={
        <>
          {deliveries.isEnabled &&
            (deliveries.isError || deliveries.data?.pages.some((page) => page.partial)) && (
              <StatusNotice as="span" tone="info" role="status">
                {interfaceCopy('部分会话的成果暂不可读')}{' '}
                <ControlButton onClick={() => void deliveries.refetch()}>
                  {interfaceCopy('重试')}
                </ControlButton>
              </StatusNotice>
            )}
          {(directory?.hasMore || (deliveries.isEnabled && deliveries.hasNextPage)) && (
            <ControlButton
              htmlType="button"
              disabled={loading || deliveries.isFetchingNextPage}
              onClick={() => {
                if (directory?.hasMore) setOffset(directory.data.length);
                if (deliveries.isEnabled && deliveries.hasNextPage) void deliveries.fetchNextPage();
              }}
            >
              {interfaceCopy('加载更多')}
            </ControlButton>
          )}
        </>
      }
    />
  );
  return (
    <>
      <DocumentNavigationGuard active={Boolean(opened)} canLeave={canLeave} />
      <div className={compact ? 'compact-files-content' : 'materials-library'}>
        <MaterialPreviewLayout
          replaceList
          previewKey={previewEntry ? catalogFileKey(previewEntry) : activeDelivery?.id}
          onReturn={closePreview}
          preview={
            previewEntry ? (
              <>
                <MaterialDetailHeader
                  title={previewEntry.name}
                  backLabel={interfaceCopy('返回文件列表')}
                  onBack={closePreview}
                  meta={
                    treePreview?.path ??
                    [title, ...(directory?.ancestors ?? []).map((part) => part.name)].join(' / ')
                  }
                  actions={
                    <ControlButton onClick={() => void open(catalogRow(previewEntry))}>
                      {interfaceCopy('打开')}
                    </ControlButton>
                  }
                />
                <FilePreviewContent
                  key={catalogFileKey(previewEntry)}
                  entry={previewEntry}
                  purpose="input"
                  onClose={closePreview}
                  onFailure={ignorePreviewFailure}
                />
              </>
            ) : (
              activeDelivery && (
                <ResultPreview key={activeDelivery.id} row={activeDelivery} onBack={closePreview} />
              )
            )
          }
        >
          {explorer}
        </MaterialPreviewLayout>
      </div>
      {error && folderId && !directory && (
        <ControlButton htmlType="button" onClick={() => void navigate('')}>
          {interfaceCopy('返回会话产物')}
        </ControlButton>
      )}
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
// The embedded reader renders its own load and retry state.
const ignorePreviewFailure = () => {};
function formatFileSize(bytes: number) {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
const fileTypeNames: Record<string, string> = {
  doc: '文档',
  docx: '文档',
  md: '文档',
  markdown: '文档',
  txt: '文档',
  xls: '电子表格',
  xlsx: '电子表格',
  csv: '电子表格',
  ppt: '演示文稿',
  pptx: '演示文稿',
  pdf: 'PDF 文档',
  mp3: '音频',
  m4a: '音频',
  wav: '音频',
  aac: '音频',
  flac: '音频',
  ogg: '音频'
};
export function fileTypeName(name: string, kind: string) {
  const ext = name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase();
  return fileTypeNames[ext ?? ''] ?? (kind === 'document' ? '文档' : '附件');
}
export function formatMaterialTime(iso: string) {
  const date = new Date(iso);
  const now = new Date();
  const time = date.toLocaleTimeString(interfaceLocale(), {
    hour: '2-digit',
    minute: '2-digit'
  });
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (days === 0) return `${interfaceCopy('今天')} ${time}`;
  if (days === 1) return `${interfaceCopy('昨天')} ${time}`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return sameYear
    ? date.toLocaleDateString(interfaceLocale(), { month: 'long', day: 'numeric' })
    : date.toLocaleDateString(interfaceLocale(), {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });
}
