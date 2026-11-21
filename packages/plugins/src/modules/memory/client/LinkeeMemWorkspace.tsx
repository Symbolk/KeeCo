import { useId } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Button, ContentState } from '@keeco/components/basic';
import { ViewTabs } from '@keeco/components/basic/ViewTabs';
import { useMemoryLibraries } from '@keeco/plugins/memory/client';
import { librarySections, pluginMemoryLibraryHref } from '@keeco/plugins/memory/client/sections';
import { hasMobileNativeCarrier } from '@keeco/shared/api/mobileNativeTransport';
import { useAuth } from '@keeco/shared/auth';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import MemoryPage from './MemoryPage';
import { MemoryLibraries } from './MemoryLibraries';

export default function LinkeeMemWorkspace() {
  const [params] = useSearchParams();
  if (!hasMobileNativeCarrier() && (params.has('library') || params.get('view') === 'libraries'))
    return <MemoryLibraries inPlugin />;
  return <MemoryWorkspaceHome />;
}

function MemoryWorkspaceHome() {
  const [params, setParams] = useSearchParams();
  const supportsLibraries = !hasMobileNativeCarrier();
  const { libraries } = useMemoryLibraries(supportsLibraries);
  const { user } = useAuth();
  const local = user?.kind === 'local-owner';
  const tabs = useId();
  const requested = supportsLibraries
    ? librarySections.find((section) => section.value === params.get('view'))
    : undefined;
  const selected = requested?.value ?? 'memories';
  const connections = libraries.data?.connections ?? [];
  const current = connections.find((row) => row.coreMemoryClient);
  if (
    supportsLibraries &&
    !libraries.isError &&
    current &&
    !params.has('section') &&
    !params.has('scope')
  ) {
    return (
      <Navigate replace to={pluginMemoryLibraryHref(current.installationId, requested?.value)} />
    );
  }
  const available = connections.filter(
    (row) => row.canBrowse && row.access.sections.includes(selected)
  );
  const openLibrary = (id: string) => pluginMemoryLibraryHref(id, selected);
  const chooseView = (value: typeof selected) => {
    const next = new URLSearchParams(params);
    if (value === 'memories') next.delete('view');
    else next.set('view', value);
    setParams(next);
  };
  return (
    <section className="memory-catalog memory-catalog-section">
      <header className="memory-heading">
        <nav className="memory-library-path" aria-label={copy('记忆库路径')}>
          <ol>
            <li>
              <Link to="/market/plugins">{copy('插件')}</Link>
            </li>
            <li>
              <ChevronRight size={14} aria-hidden />
              <Link to="/market/plugins?plugin=linkeemem">LinkeeMem</Link>
            </li>
            <li>
              <ChevronRight size={14} aria-hidden />
              <h1 aria-current="page">{copy('记忆库')}</h1>
            </li>
          </ol>
        </nav>
        {selected === 'memories' && connections.length > 0 && (
          <Link to={pluginMemoryLibraryHref()}>{copy('全部记忆库')}</Link>
        )}
      </header>
      {supportsLibraries && (
        <ViewTabs
          id={tabs}
          panelId={tabs + '-panel'}
          label={copy('记忆库内容')}
          value={selected}
          onChange={chooseView}
          items={librarySections.map(({ value, label }) => ({ key: value, label: copy(label) }))}
        />
      )}
      <div
        id={tabs + '-panel'}
        role={supportsLibraries ? 'tabpanel' : undefined}
        aria-labelledby={supportsLibraries ? tabs + '-' + selected + '-tab' : undefined}
      >
        {selected === 'memories' ? (
          <MemoryPage inPlugin />
        ) : libraries.isError ? (
          <ContentState
            tone="error"
            title={copy('无法读取独立记忆库')}
            actions={<Button onClick={() => void libraries.refetch()}>{copy('重试')}</Button>}
          />
        ) : libraries.isPending ? (
          <ContentState busy title={copy('正在读取连接配置…')} />
        ) : available.length === 1 ? (
          <Navigate replace to={openLibrary(available[0]!.installationId)} />
        ) : available.length ? (
          <ul className="memory-catalog-grid memory-library-list">
            {available.map((row) => (
              <li key={row.installationId}>
                <Link className="memory-catalog-card" to={openLibrary(row.installationId)}>
                  {row.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <ContentState
            title={copy(connections.length ? '此内容当前不可访问' : '尚未连接独立记忆库')}
            description={copy(
              connections.length
                ? '请在记忆库的连接设置中核对读取权限。'
                : local
                  ? '在本机启动独立 LinkeeMem 服务后，可以检测并连接它。'
                  : '此类内容由独立 LinkeeMem 服务提供。请联系部署管理员接入记忆库。'
            )}
            actions={
              connections.length ? (
                <Link to={pluginMemoryLibraryHref()}>{copy('全部记忆库')}</Link>
              ) : local ? (
                <Link to="/market/plugins?plugin=linkeemem#detect-memory">
                  {copy('检测本机服务')}
                </Link>
              ) : (
                <Link to="/market/mcp">{copy('MCP 注册中心')}</Link>
              )
            }
          />
        )}
      </div>
    </section>
  );
}
