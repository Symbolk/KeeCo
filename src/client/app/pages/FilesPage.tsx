import { DocumentNavigationGuard } from '../../shared/agent/DocumentNavigationGuard';
import { WindowToolbar } from '../../shared/workspace/WindowToolbar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Users,
  LayoutGrid,
  List,
  ChevronRight,
  FileText,
  Home,
  ListTodo,
  Paperclip,
  RefreshCw,
  Sidebar,
  Search
} from 'lucide-react';
import { apiQuery } from '@tlaic/shared/api';
import { GuestAccessEmpty, useSignedIn } from '../guestAccess';
import { FilesScopeResources, type FilesSection } from '../workspace/WorkspaceAppPanels';
import {
  FileEntryArtwork,
  readFileDirectory,
  type FileEntry,
  type FileList
} from '../workspace/FileEntries';
import { OfficePreviewSurface } from '../../shared/agent/OfficePreview';
import { resolveOfficeDocumentFormat } from '../../shared/api/office';
import { downloadAgentAttachment } from '../../shared/api/agentAttachments';
import './FilesPage.css';

export default function FilesPage() {
  const signedIn = useSignedIn();
  const [params, setParams] = useSearchParams();
  const section: FilesSection =
    params.get('section') === 'tenant'
      ? 'tenant'
      : params.get('section') === 'results'
        ? 'results'
        : 'self';
  const [rootRevision, setRootRevision] = useState(0);
  function switchSection(next: FilesSection) {
    setParams({
      ...(next === 'self' ? {} : { section: next }),
      ...(params.get('layout') === 'list' ? { layout: 'list' } : {})
    });
    if (next === 'self') setRootRevision((value) => value + 1);
  }
  return (
    <main className="files-page workspace-app-page" aria-label="文件与资料">
      {!signedIn ? (
        <GuestAccessEmpty description="登录后查看你的文件与资料" />
      ) : (
        <div className="files-explorer">
          <aside className="files-navigation" aria-label="工作空间位置">
            <div className="files-navigation-title">工作空间</div>
            <nav aria-label="工作空间导航">
              {(
                [
                  { value: 'self', label: '个人空间', Icon: Home },
                  { value: 'tenant', label: '团队空间', Icon: Users },
                  { value: 'results', label: '工作成果', Icon: ListTodo }
                ] as const
              ).map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  className={section === value ? 'is-current' : undefined}
                  aria-current={section === value ? 'page' : undefined}
                  onClick={() => switchSection(value)}
                >
                  <Icon size={17} aria-hidden />
                  {label}
                </button>
              ))}
            </nav>
          </aside>
          {section === 'self' ? (
            <FilesBrowserPage key={rootRevision} />
          ) : (
            <section className="files-main">
              <WindowToolbar className="files-commandbar">
                <nav className="files-breadcrumbs" aria-label="文件夹路径">
                  <button type="button" aria-current="page" onClick={() => switchSection(section)}>
                    {section === 'tenant' ? <Users size={16} /> : <ListTodo size={16} />}
                    <span>{section === 'tenant' ? '团队空间' : '工作成果'}</span>
                  </button>
                </nav>
                <Link
                  className="files-icon-button"
                  to={section === 'tenant' ? '/knowledge?scope=tenant' : '/matters'}
                  aria-label={section === 'tenant' ? '查找团队资料' : '查看全部工作成果'}
                >
                  <Search size={17} />
                </Link>
              </WindowToolbar>
              <div className="files-scope-content">
                <FilesScopeResources section={section} expanded />
              </div>
            </section>
          )}
        </div>
      )}
    </main>
  );
}

function FilesBrowserPage() {
  const signedIn = useSignedIn();
  const [params, setParams] = useSearchParams();
  const folderId = params.get('folderId') ?? '';
  const fileId = params.get('fileId') ?? '';
  const fileKind = params.get('fileKind') ?? '';
  const [offset, setOffset] = useState(0);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [ancestors, setAncestors] = useState<FileList['ancestors']>([]);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [showDetails, setShowDetails] = useState(false);
  const layout = params.get('layout') === 'list' ? 'list' : 'grid';
  const layoutQuery = layout === 'list' ? '&layout=list' : '';
  function setLayout(value: string) {
    const next = new URLSearchParams(params);
    next.set('layout', value);
    setParams(next, { replace: true });
  }
  const [directEntry, setDirectEntry] = useState<{ key: string; entry: FileEntry }>();
  const [entryError, setEntryError] = useState('');
  const closeGuard = useRef<(() => boolean) | undefined>(undefined);
  const registerCloseGuard = useCallback((guard: (() => boolean) | undefined) => {
    closeGuard.current = guard;
  }, []);
  const canLeave = useCallback(() => closeGuard.current?.() ?? true, []);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void readFileDirectory(folderId, offset, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setEntries((current) => (offset === 0 ? result.data : [...current, ...result.data]));
        setAncestors(result.ancestors);
        setHasMore(result.hasMore);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : '文件列表暂时无法加载');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [folderId, offset, refreshKey, signedIn]);

  useEffect(() => {
    if (!signedIn || !fileId || (fileKind !== 'document' && fileKind !== 'attachment')) return;
    const controller = new AbortController();
    setEntryError('');
    void apiQuery<FileEntry>('/api/v1/files/entry', {
      query: { kind: fileKind, id: fileId },
      signal: controller.signal
    })
      .then((entry) => {
        if (!controller.signal.aborted) setDirectEntry({ key: `${fileKind}:${fileId}`, entry });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setEntryError(reason instanceof Error ? reason.message : '文件详情暂时无法加载');
      });
    return () => controller.abort();
  }, [fileId, fileKind, signedIn]);

  function openFolder(id: string) {
    setEntries([]);
    setOffset(0);
    setParams({ ...(id ? { folderId: id } : {}), ...(layout === 'list' ? { layout } : {}) });
  }

  function closeFile() {
    const next = new URLSearchParams(params);
    next.delete('fileId');
    next.delete('fileKind');
    setParams(next);
    setShowDetails(false);
  }

  const selected =
    directEntry?.key === `${fileKind}:${fileId}`
      ? directEntry.entry
      : entries.find((entry) => entry.id === fileId);
  const selectedFile =
    selected?.kind === 'document' || selected?.kind === 'attachment' ? selected : undefined;
  return (
    <section className="files-main">
      <DocumentNavigationGuard active={Boolean(selectedFile)} canLeave={canLeave} />
      <WindowToolbar className="files-commandbar">
        <nav className="files-breadcrumbs" aria-label="文件夹路径">
          <button type="button" onClick={() => openFolder('')}>
            <Home size={16} aria-hidden />
            <span>我的文件</span>
          </button>
          {ancestors.map((ancestor) => (
            <span className="files-crumb" key={ancestor.id}>
              <ChevronRight size={14} aria-hidden />
              <button type="button" onClick={() => openFolder(ancestor.id)}>
                {ancestor.name}
              </button>
            </span>
          ))}
        </nav>
        <div className="files-view-switch tm-option-switch" role="group" aria-label="文件显示方式">
          <button
            type="button"
            aria-label="平铺视图"
            aria-pressed={layout === 'grid'}
            onClick={() => setLayout('grid')}
          >
            <LayoutGrid size={17} />
          </button>
          <button
            type="button"
            aria-label="列表视图"
            aria-pressed={layout === 'list'}
            onClick={() => setLayout('list')}
          >
            <List size={17} />
          </button>
        </div>
        <button
          type="button"
          className="files-icon-button"
          aria-label="刷新文件列表"
          title="刷新文件列表"
          onClick={() => {
            setEntries([]);
            setOffset(0);
            setRefreshKey((value) => value + 1);
          }}
        >
          <RefreshCw size={17} aria-hidden />
        </button>
        {selectedFile &&
        (selectedFile.kind === 'document' || resolveOfficeDocumentFormat(selectedFile.name)) ? (
          <Link
            className="files-collaborate"
            to={`/session?${selectedFile.kind === 'document' ? 'documentId' : 'attachmentId'}=${encodeURIComponent(selectedFile.id)}`}
          >
            与 AI 协作
          </Link>
        ) : null}
        <button
          type="button"
          className={`files-details-toggle${showDetails ? ' is-active' : ''}`}
          aria-pressed={showDetails}
          onClick={() => setShowDetails((value) => !value)}
        >
          <Sidebar size={17} aria-hidden />
          详情
        </button>
      </WindowToolbar>
      {error ? (
        <p className="files-message" role="alert">
          {error}
        </p>
      ) : null}
      <div className={`files-layout${showDetails && selectedFile ? ' has-detail' : ''}`}>
        {selectedFile ? (
          <section className="files-content-view" aria-label="文件内容">
            {selectedFile.kind === 'document' ||
            resolveOfficeDocumentFormat(undefined, undefined, selectedFile.name) ? (
              <OfficePreviewSurface
                key={`${selectedFile.kind}:${selectedFile.id}`}
                documentId={selectedFile.kind === 'document' ? selectedFile.id : undefined}
                attachmentId={selectedFile.kind === 'attachment' ? selectedFile.id : undefined}
                name={selectedFile.name}
                onClose={closeFile}
                agentEditing={false}
                registerCloseGuard={registerCloseGuard}
                docked
              />
            ) : (
              <div className="files-unsupported">
                <h2>{selectedFile.name}</h2>
                <p>此格式暂不支持在线预览，可下载后打开。</p>
                <button
                  type="button"
                  onClick={() => {
                    void downloadAgentAttachment(selectedFile.id, selectedFile.name).catch(() =>
                      setEntryError('文件下载失败，请重试')
                    );
                  }}
                >
                  下载文件
                </button>
                <button type="button" onClick={closeFile}>
                  返回文件列表
                </button>
                {entryError ? <p role="alert">{entryError}</p> : null}
              </div>
            )}
          </section>
        ) : (
          <div className={`files-list files-list-${layout}`} aria-label="文件列表">
            <div className="files-list-head" aria-hidden="true">
              <span>名称</span>
              <span>修改日期</span>
              <span>类型</span>
              <span>大小</span>
            </div>
            {entries.map((entry) => (
              <Link
                key={`${entry.kind}:${entry.id}`}
                to={
                  entry.kind === 'folder'
                    ? `/files?folderId=${encodeURIComponent(entry.id)}${layoutQuery}`
                    : `/files?${folderId ? `folderId=${encodeURIComponent(folderId)}&` : ''}fileKind=${entry.kind}&fileId=${encodeURIComponent(entry.id)}${layoutQuery}`
                }
                className={entry.id === fileId ? 'is-selected' : ''}
                onClick={() => {
                  if (entry.kind === 'folder') {
                    setEntries([]);
                    setOffset(0);
                  }
                }}
              >
                <FileEntryArtwork entry={entry} />
                <span className="files-entry-name">{entry.name}</span>
                <time dateTime={entry.updatedAt}>
                  {new Date(entry.updatedAt).toLocaleDateString()}
                </time>
                <small className="files-entry-kind">
                  {entry.kind === 'folder' ? '文件夹' : entry.kind === 'document' ? '文档' : '附件'}
                </small>
                <small className="files-entry-size">
                  {entry.kind === 'folder' ? '—' : formatFileSize(entry.sizeBytes)}
                </small>
              </Link>
            ))}
            {loading && <p className="files-message">正在加载文件…</p>}
            {!loading && !error && entries.length === 0 && (
              <p className="files-message">这里还没有文件</p>
            )}
            {!loading && hasMore && (
              <button
                type="button"
                className="files-load-more"
                onClick={() => setOffset((value) => value + 100)}
              >
                加载更多
              </button>
            )}
          </div>
        )}
        {showDetails && selectedFile && (
          <aside className="files-detail" aria-label="文件详情">
            <div className="files-detail-icon">
              {selectedFile.kind === 'attachment' ? (
                <Paperclip size={28} aria-hidden />
              ) : (
                <FileText size={28} aria-hidden />
              )}
            </div>
            <h2>{selectedFile.name}</h2>
            <dl>
              <dt>类型</dt>
              <dd>{selectedFile.kind === 'document' ? '文档' : '附件'}</dd>
              <dt>格式</dt>
              <dd>{selectedFile.mediaType}</dd>
              <dt>大小</dt>
              <dd>{formatFileSize(selectedFile.sizeBytes)}</dd>
              <dt>更新时间</dt>
              <dd>{new Date(selectedFile.updatedAt).toLocaleString()}</dd>
            </dl>
          </aside>
        )}
        {fileId && !selected && !loading && !error && (
          <p role="status">{entryError || '正在加载文件详情…'}</p>
        )}
      </div>
      <footer className="files-statusbar">
        {entries.length} 个项目{selectedFile ? ' · 已选择 1 个项目' : ''}
      </footer>
    </section>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
