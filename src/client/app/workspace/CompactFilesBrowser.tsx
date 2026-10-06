import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Folder, LayoutGrid, List, Search } from 'lucide-react';
import { FileEntryArtwork, readFileDirectory, type FileEntry, type FileList } from './FileEntries';
import { QueryMessage } from './WorkspacePanelPrimitives';
import './CompactFilesBrowser.css';

export function CompactFilesBrowser({
  signedIn,
  section,
  scopeContent,
  navigation,
  onLocationChange
}: {
  signedIn: boolean;
  section: 'self' | 'tenant' | 'results';
  scopeContent?: ReactNode;
  navigation: ReactNode;
  onLocationChange?: (href: string) => void;
}) {
  const [folderId, setFolderId] = useState('');
  const [selected, setSelected] = useState<FileEntry>();
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [directory, setDirectory] = useState<FileList>();
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void readFileDirectory(folderId, offset, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted)
          setDirectory((current) =>
            offset && current ? { ...result, data: [...current.data, ...result.data] } : result
          );
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [folderId, offset, revision, signedIn]);

  useEffect(() => {
    if (section !== 'self') return;
    const params = new URLSearchParams({ section: 'self' });
    if (folderId) params.set('folderId', folderId);
    if (selected) {
      params.set('fileKind', selected.kind);
      params.set('fileId', selected.id);
    }
    if (layout === 'list') params.set('layout', layout);
    onLocationChange?.(`/files?${params}`);
  }, [folderId, selected, layout, onLocationChange, section]);

  function openFolder(id: string) {
    setFolderId(id);
    setSelected(undefined);
    if (id !== folderId) {
      setDirectory(undefined);
      setLoading(true);
      setOffset(0);
    }
  }
  return (
    <>
      <div className="os-files-toolbar compact-files-toolbar">
        <nav aria-label="文件夹路径" className="compact-files-path">
          <button type="button" onClick={() => section === 'self' && openFolder('')}>
            <Folder size={14} />
            <span>
              {section === 'self' ? '我的文件' : section === 'tenant' ? '团队空间' : '工作成果'}
            </span>
          </button>
          {section === 'self' &&
            directory?.ancestors.map((ancestor) => (
              <span key={ancestor.id}>
                <ChevronRight size={12} />
                <button type="button" onClick={() => openFolder(ancestor.id)}>
                  {ancestor.name}
                </button>
              </span>
            ))}
        </nav>
        {section === 'self' ? (
          <div
            className="compact-files-views tm-option-switch"
            role="group"
            aria-label="文件显示方式"
          >
            <button
              type="button"
              aria-label="平铺视图"
              aria-pressed={layout === 'grid'}
              onClick={() => setLayout('grid')}
            >
              <LayoutGrid size={14} />
            </button>
            <button
              type="button"
              aria-label="列表视图"
              aria-pressed={layout === 'list'}
              onClick={() => setLayout('list')}
            >
              <List size={14} />
            </button>
          </div>
        ) : (
          <Link
            className="compact-files-search"
            to={section === 'tenant' ? '/knowledge?scope=tenant' : '/matters'}
            aria-label="查找文档"
          >
            <Search size={14} />
          </Link>
        )}
      </div>
      <div className="os-files-body">
        {navigation}
        <div
          className="os-files-section-content compact-files-content"
          role="region"
          aria-label={
            section === 'self' ? '个人资料' : section === 'tenant' ? '团队资料' : '工作成果列表'
          }
        >
          <div hidden={section !== 'self'}>
            <QueryMessage
              signedIn={signedIn}
              loading={loading && !directory}
              error={error}
              empty="这里还没有文件"
              count={directory?.data.length ?? 0}
              retry={() => setRevision((value) => value + 1)}
            >
              <div
                className={`compact-files-entries compact-files-${layout}`}
                aria-label="文件列表"
              >
                {directory?.data.map((entry) => (
                  <button
                    type="button"
                    key={`${entry.kind}:${entry.id}`}
                    title={entry.name}
                    aria-pressed={selected?.id === entry.id && selected.kind === entry.kind}
                    onClick={() =>
                      entry.kind === 'folder' ? openFolder(entry.id) : setSelected(entry)
                    }
                  >
                    <FileEntryArtwork entry={entry} />
                    <span className="compact-file-name">{entry.name}</span>
                  </button>
                ))}
              </div>
              {directory?.hasMore && (
                <button
                  className="compact-files-more"
                  disabled={loading}
                  onClick={() => setOffset((value) => value + 100)}
                >
                  {loading ? '正在加载…' : '加载更多'}
                </button>
              )}
            </QueryMessage>
            {selected && (
              <div className="compact-files-selection" role="status">
                已选择 {selected.name}
              </div>
            )}
          </div>
          {scopeContent}
        </div>
      </div>
    </>
  );
}
