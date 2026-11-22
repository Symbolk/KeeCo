import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { pluginMemberHref, registeredMcpHref } from '@keeco/shared/pluginUI/catalogLinks';
import './MemoryPage.css';
import { useRef } from 'react';
import { ChevronRight, Settings2 } from 'lucide-react';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { MemoryLibraryBrowser } from '@keeco/plugins/memory/client/MemoryLibraryBrowser';
import { Button, ContentState } from '@keeco/components/basic';
import { useMemoryLibraries } from '@keeco/plugins/memory/client';
import { pluginMemoryLibraryHref } from '@keeco/plugins/memory/client/sections';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import {
  linkeeMemWorkspaceHref,
  type MemoryLibraryRegistration
} from '@keeco/plugins/memory/public';
import { pluginStatusLabels } from '@keeco/shared/pluginUI/pluginStatusLabels';

export function MemoryLibraries({ inPlugin = false }: { inPlugin?: boolean }) {
  const { user } = useAuth();
  // Drop registration drafts and credential fields on an identity change.
  return (
    <Libraries
      key={JSON.stringify([user?.tenantId, authSubjectId(user)])}
      owner={authSubjectId(user)}
      tenant={user?.tenantId}
      inPlugin={inPlugin}
    />
  );
}

function Libraries({
  owner,
  tenant,
  inPlugin
}: {
  owner: string | undefined;
  tenant: string | null | undefined;
  inPlugin: boolean;
}) {
  const { libraries } = useMemoryLibraries();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const view = params.get('view');
  const { state } = useLocation();
  const catalogSearch =
    typeof state?.pluginCatalogSearch === 'string' ? state.pluginCatalogSearch : '';
  const registryReturn =
    typeof state?.mcpRegistryReturn === 'string' &&
    /^\/market\/mcp(?:\?|$)/.test(state.mcpRegistryReturn)
      ? state.mcpRegistryReturn
      : undefined;
  const navigationState = { pluginCatalogSearch: catalogSearch, mcpRegistryReturn: registryReturn };
  const libraryHref = inPlugin ? pluginMemoryLibraryHref : linkeeMemWorkspaceHref;
  const lastLibrary = useRef('');
  const id = params.get('library');
  const current = libraries.data?.connections.find((row) => row.installationId === id);
  const settings = (row: MemoryLibraryRegistration) => {
    if (row.coreMemoryClient)
      navigate(
        pluginMemberHref('linkeemem', 'mcp', {
          member: 'mcp:linkeemem',
          installation: row.installationId,
          packageId: row.packageId
        })
      );
    else navigate(registeredMcpHref(row.installationId, 'mcp:linkeemem'));
  };
  const identity = JSON.stringify([tenant, owner]);
  return (
    <section className="memory-catalog memory-catalog-section">
      <header className="memory-heading">
        <nav className="memory-library-path" aria-label={copy('记忆库路径')}>
          <ol>
            <li>
              <Link to={registryReturn ?? { pathname: '/market/plugins', search: catalogSearch }}>
                {copy(registryReturn ? 'MCP 注册中心' : '插件')}
              </Link>
            </li>
            <li>
              <ChevronRight size={14} aria-hidden />
              {id ? (
                <Link
                  to={
                    current?.coreMemoryClient || inPlugin
                      ? '/market/plugins?plugin=linkeemem'
                      : libraryHref()
                  }
                  state={navigationState}
                  onClick={() => {
                    lastLibrary.current = id;
                  }}
                >
                  LinkeeMem
                </Link>
              ) : (
                <h1 aria-current="page">LinkeeMem</h1>
              )}
            </li>
            {id && (
              <li>
                <ChevronRight size={14} aria-hidden />
                <h1 aria-current="page">
                  {current?.coreMemoryClient ? copy('记忆库') : (current?.name ?? copy('记忆库'))}
                </h1>
              </li>
            )}
          </ol>
        </nav>
        {current ? (
          <Button icon={<Settings2 size={16} aria-hidden />} onClick={() => settings(current)}>
            {copy('连接设置')}
          </Button>
        ) : (
          !id && <Link to="/market/plugins?plugin=linkeemem">{copy('管理 LinkeeMem')}</Link>
        )}
      </header>
      {libraries.isError ? (
        <ContentState
          tone="error"
          title={copy('无法读取独立记忆库')}
          actions={<Button onClick={() => void libraries.refetch()}>{copy('重试')}</Button>}
        />
      ) : libraries.isPending ? (
        <ContentState busy title={copy('正在读取连接配置…')} />
      ) : current ? (
        view && !current.access.sections.some((section) => section === view) ? (
          <ContentState
            title={copy('此内容当前不可访问')}
            actions={
              <Link to={libraryHref(id)} state={navigationState}>
                {copy('返回记忆库')}
              </Link>
            }
          />
        ) : current.canBrowse ? (
          <MemoryLibraryBrowser
            key={current.installationId}
            installationId={current.installationId}
            access={current.access}
            requestedView={view}
            onViewChange={(next) => {
              const updated = new URLSearchParams(params);
              updated.set('view', next);
              setParams(updated, { state: navigationState });
            }}
            identity={identity}
            onSettings={() => settings(current)}
          />
        ) : (
          <ContentState title={copy('当前连接无法读取此内容')} />
        )
      ) : id ? (
        <ContentState title={copy('找不到这个记忆库')} />
      ) : libraries.data.connections.length ? (
        <ul className="memory-catalog-grid memory-library-list">
          {libraries.data.connections.map((row) => (
            <li key={row.installationId}>
              <Link
                className="memory-catalog-card"
                to={libraryHref(row.installationId)}
                state={navigationState}
                onClick={() => {
                  lastLibrary.current = row.installationId;
                }}
                ref={(node) => {
                  if (node && lastLibrary.current === row.installationId) {
                    node.focus();
                    lastLibrary.current = '';
                  }
                }}
                aria-label={row.name}
              >
                <spectrumIcons.memory size={48} aria-hidden />
                <span className="memory-card-copy">
                  <strong>{row.name}</strong>
                  <StatusNotice
                    as="span"
                    tone={
                      !row.canBrowse && ['active', 'partially_active'].includes(row.status)
                        ? 'warning'
                        : 'info'
                    }
                  >
                    {!row.canBrowse && ['active', 'partially_active'].includes(row.status)
                      ? copy('暂不可用')
                      : (pluginStatusLabels[row.status] ?? copy('状态待确认'))}
                  </StatusNotice>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <StatusNotice as="p" tone="warning" className="memory-muted">
          {copy('尚未连接独立记忆库')}
        </StatusNotice>
      )}
    </section>
  );
}
