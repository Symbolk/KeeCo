import '../../pages/memory/MemoryPage.css';
import { useRef, useState } from 'react';
import { ChevronRight, Settings2 } from 'lucide-react';
import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { MemoryLibraryBrowser } from '@keeco/plugins/builtin/memory/client/MemoryLibraryBrowser';
import { useQueryClient } from '@tanstack/react-query';
import { Button, ContentState, Modal, PrimaryActionButton } from '@keeco/components/basic';
import { useMemoryLibraries } from '@keeco/plugins/builtin/memory/client';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import {
  linKeeMemConnection,
  linKeeMemWorkspaceHref,
  type MemoryLibraryRegistration
} from '@keeco/plugins/builtin/memory/public';
import { McpRegistrationDialog } from '../../pages/McpRegistrationDialog';
import { StandardPluginManagement } from '../../pages/StandardPluginManagement';
import { pluginStatusLabels } from './statusLabels';

export function MemoryLibraries() {
  const { user } = useAuth();
  // Drop registration drafts and credential fields on an identity change.
  return (
    <Libraries
      key={JSON.stringify([user?.tenantId, authSubjectId(user)])}
      owner={authSubjectId(user)}
      tenant={user?.tenantId}
    />
  );
}

function Libraries({
  owner,
  tenant
}: {
  owner: string | undefined;
  tenant: string | null | undefined;
}) {
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [managed, setManaged] = useState<MemoryLibraryRegistration>();
  const { libraries, queryKey } = useMemoryLibraries();
  const [params] = useSearchParams();
  const { state } = useLocation();
  const catalogSearch =
    typeof state?.pluginCatalogSearch === 'string' ? state.pluginCatalogSearch : '';
  const registryReturn =
    typeof state?.mcpRegistryReturn === 'string' &&
    /^\/market\/mcp(?:\?|$)/.test(state.mcpRegistryReturn)
      ? state.mcpRegistryReturn
      : undefined;
  const navigationState = { pluginCatalogSearch: catalogSearch, mcpRegistryReturn: registryReturn };
  const lastLibrary = useRef('');
  const id = params.get('library');
  const current = libraries.data?.connections.find((row) => row.installationId === id);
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
                  to={linKeeMemWorkspaceHref()}
                  state={navigationState}
                  onClick={() => {
                    lastLibrary.current = id;
                  }}
                >
                  LinKeeMem
                </Link>
              ) : (
                <h1 aria-current="page">LinKeeMem</h1>
              )}
            </li>
            {id && (
              <li>
                <ChevronRight size={14} aria-hidden />
                <h1 aria-current="page">{current?.name ?? copy('记忆库')}</h1>
              </li>
            )}
          </ol>
        </nav>
        {current ? (
          <Button icon={<Settings2 size={16} aria-hidden />} onClick={() => setManaged(current)}>
            {copy('连接设置')}
          </Button>
        ) : (
          !id && (
            <PrimaryActionButton onClick={() => setAdding(true)}>
              {copy('连接独立记忆库')}
            </PrimaryActionButton>
          )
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
        current.canBrowse ? (
          <MemoryLibraryBrowser
            key={current.installationId}
            installationId={current.installationId}
            access={current.access}
            identity={identity}
            paused={!!managed}
            onSettings={() => setManaged(current)}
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
                to={linKeeMemWorkspaceHref(row.installationId)}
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
                  <span>
                    {!row.canBrowse && ['active', 'partially_active'].includes(row.status)
                      ? copy('暂不可用')
                      : (pluginStatusLabels[row.status] ?? copy('状态待确认'))}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="memory-muted">{copy('尚未连接独立记忆库')}</p>
      )}
      {adding && (
        <McpRegistrationDialog
          open
          integration={linKeeMemConnection.serverName}
          onClose={() => setAdding(false)}
          onConnected={() => {
            void client.invalidateQueries({ queryKey });
            void client.invalidateQueries({ queryKey: ['mcp-registry'] });
          }}
        />
      )}
      {managed && (
        <Modal
          open
          title={managed.name}
          footer={null}
          onCancel={() => {
            void client.resetQueries({
              queryKey: ['linkeemem-content', identity, managed.installationId]
            });
            setManaged(undefined);
            void client.invalidateQueries({ queryKey });
          }}
        >
          <StandardPluginManagement
            packageKey={managed.packageKey}
            packageId={managed.packageId}
            installationId={managed.installationId}
            connectionOnly
          />
        </Modal>
      )}
    </section>
  );
}
