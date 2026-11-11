import { apiQuery } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Library,
  Files,
  Folders,
  Clock3,
  BookOpen,
  Star,
  Brain,
  Calendar,
  Database,
  FileText
} from 'lucide-react';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { Select } from '@keeco/components/basic';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { NewDocumentButton } from '@keeco/plugins/builtin/office/client/NewDocumentButton';
import { useSignedIn } from '@keeco/shared/auth/useSignedIn';
import type { FileEntry } from './FileEntries';

export const materialSections = [
  { key: 'all', label: '全部', href: '/files', icon: Library },
  { key: 'self', label: '我的文件', href: '/files?section=self', icon: Files },
  { key: 'tenant', label: '共享资料', href: '/files?section=tenant', icon: Folders },
  { key: 'results', label: '工作成果', href: '/files?section=results', icon: Clock3 },
  { key: 'knowledge', label: '知识库', href: '/knowledge', icon: BookOpen },
  { key: 'highlights', label: '收藏夹', href: '/highlights', icon: Star },
  { key: 'memory', label: '记忆', href: '/memory/personal', icon: Brain },
  { key: 'meetings', label: '会议', href: '/files/meetings', icon: Calendar },
  { key: 'sources', label: '已接入资料', href: '/files/sources', icon: Database }
];
export function materialSection(pathname: string, search: string) {
  const params = new URLSearchParams(search);
  if (pathname === '/files') {
    const section = params.get('section');
    if (section === 'tenant' || section === 'results' || section === 'self') return section;
    return ['folderId', 'fileId', 'type'].some((k) => params.has(k)) ? 'self' : 'all';
  }
  return materialSections.find((item) => item.href.split('?')[0] === pathname)?.key ?? 'all';
}
type Recent = { href: string; name: string };
const RecentContext = createContext<{
  items: Recent[];
  remember: (row: Recent) => void;
  forget: (href: string) => void;
} | null>(null);
export const useMaterialHistory = () => useContext(RecentContext);
export function personalFileHref(entry: Pick<FileEntry, 'id' | 'kind' | 'parentId'>) {
  const params = new URLSearchParams({ section: 'self', fileKind: entry.kind, fileId: entry.id });
  if (entry.parentId) params.set('folderId', entry.parentId);
  return '/files?' + params;
}
export function MaterialHistory({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const storageKey = 'keeco.materials.recent:' + user?.tenantId + ':' + authSubjectId(user);
  const [items, setItems] = useState<Recent[]>([]);
  const refs = useRef<string[]>([]);
  const save = useCallback(
    (hrefs: string[]) => {
      refs.current = hrefs;
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(hrefs));
      } catch {
        /* Keep the current visit in memory. */
      }
    },
    [storageKey]
  );
  useEffect(() => {
    const controller = new AbortController();
    let saved: unknown;
    try {
      saved = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    } catch {
      return;
    }
    if (!Array.isArray(saved)) return;
    const hrefs = saved
      .filter((href): href is string => typeof href === 'string' && href.startsWith('/files?'))
      .slice(0, 8);
    refs.current = hrefs;
    void Promise.all(
      hrefs.map(async (href) => {
        const params = new URLSearchParams(href.split('?')[1]);
        const kind = params.get('fileKind'),
          id = params.get('fileId');
        if (!id || (kind !== 'attachment' && kind !== 'document')) return;
        try {
          const entry = await apiQuery<FileEntry>('/api/v1/files/entry', {
            query: { kind, id },
            signal: controller.signal
          });
          if (entry.id === id && entry.kind === kind) return { href, name: entry.name };
        } catch {
          /* Show only entries their owner still permits reading. */
        }
      })
    ).then((rows) => {
      if (controller.signal.aborted) return;
      setItems((current) =>
        [
          ...current,
          ...rows.filter((row): row is Recent =>
            Boolean(
              row &&
              refs.current.includes(row.href) &&
              !current.some((item) => item.href === row.href)
            )
          )
        ].slice(0, 8)
      );
    });
    return () => controller.abort();
  }, [storageKey]);
  const remember = useCallback(
    (row: Recent) => {
      save([row.href, ...refs.current.filter((href) => href !== row.href)].slice(0, 8));
      setItems((previous) =>
        [row, ...previous.filter((item) => item.href !== row.href)].slice(0, 8)
      );
    },
    [save]
  );
  const forget = useCallback(
    (href: string) => {
      save(refs.current.filter((item) => item !== href));
      setItems((previous) => previous.filter((item) => item.href !== href));
    },
    [save]
  );
  return (
    <RecentContext.Provider value={{ items, remember, forget }}>{children}</RecentContext.Provider>
  );
}
export function MaterialsNavigation({ current }: { current: string }) {
  const navigate = useNavigate();
  const compact = useCompactViewport();
  const signedIn = useSignedIn();
  const history = useMaterialHistory();
  return (
    <nav className="materials-navigation" aria-label={interfaceCopy('资料分类')}>
      {compact ? (
        <Select
          aria-label={interfaceCopy('资料分类')}
          value={current}
          options={materialSections.map((s) => ({ value: s.key, label: interfaceCopy(s.label) }))}
          onChange={(key) => {
            const section = materialSections.find((s) => s.key === key);
            if (section) navigate(section.href);
          }}
        />
      ) : (
        <>
          <strong>{interfaceCopy('资料空间')}</strong>
          {signedIn && (
            <NewDocumentButton
              subtle
              onOpen={(entry) => {
                navigate(personalFileHref(entry));
                return true;
              }}
            />
          )}
          <div className="materials-places">
            {materialSections.map(({ key, label, icon: Icon, href }) => (
              <Link key={key} to={href} aria-current={key === current ? 'page' : undefined}>
                <Icon size={17} aria-hidden />
                {interfaceCopy(label)}
              </Link>
            ))}
          </div>
          {Boolean(history?.items.length) && (
            <div className="materials-recent">
              <h2>{interfaceCopy('最近打开')}</h2>
              {history?.items.map((item) => (
                <Link key={item.href} to={item.href} title={item.name}>
                  <FileText size={16} aria-hidden />
                  <span>{item.name}</span>
                </Link>
              ))}
            </div>
          )}
        </>
      )}
    </nav>
  );
}
