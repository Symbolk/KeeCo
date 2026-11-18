import { useState } from 'react';
import type { McpRegistryEntry } from '@keeco/contracts';
import { Drawer, InlineTabs, Tag } from '@keeco/components/basic';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { pluginStatusLabels } from '../plugins/catalog/statusLabels';
import { PluginMcpSharing } from './PluginMcpSharing';
import { StandardPluginManagement, useManagedInstallation } from './StandardPluginManagement';

export type ManagedService = Exclude<McpRegistryEntry, { kind: 'discovered' }>;

export function serviceIdentifier(entry: McpRegistryEntry) {
  if (entry.kind === 'connection' && entry.coreMemoryClient) return 'keeco.memory';
  if (entry.kind === 'embedded') return entry.serviceKey;
  if (entry.kind === 'discovered') return entry.url;
  return JSON.stringify([
    entry.installationId,
    entry.kind === 'connection' ? entry.componentId : entry.kind
  ]);
}
export function packageServiceMark(packageKey: string) {
  return packageKey.startsWith('@keeco/bundle-')
    ? packageKey.slice('@keeco/bundle-'.length)
    : 'mcp';
}

export function serviceMark(entry: McpRegistryEntry) {
  if (entry.kind === 'embedded' && entry.serviceKey === 'keeco.memory') return 'memory';
  if (
    (entry.kind === 'connection' && entry.memoryLibrary) ||
    (entry.kind === 'discovered' && entry.managedByMemory)
  )
    return 'memory';
  if (entry.kind === 'publication') return packageServiceMark(entry.packageKey);
  return 'mcp';
}

export function ServiceRoles({ role }: { role: McpRegistryEntry['role'] }) {
  return (
    <span className="mcp-role-tags">
      <span className="mcp-visually-hidden">{copy('KeeCo 角色')}</span>
      {role !== 'client' && (
        <Tag variant="filled" color="geekblue" title="KeeCo Server">
          Server
        </Tag>
      )}
      {role !== 'server' && (
        <Tag variant="filled" color="purple" title="KeeCo Client">
          Client
        </Tag>
      )}
    </span>
  );
}
export function ServiceTitle({ name, role }: { name: string; role: McpRegistryEntry['role'] }) {
  return (
    <span className="mcp-service-title">
      <strong>{name}</strong>
      <ServiceRoles role={role} />
    </span>
  );
}

export function McpServiceDrawer({
  entry,
  name,
  local,
  ownerKey,
  onClose
}: {
  entry: ManagedService;
  name: string;
  local: boolean;
  ownerKey: string;
  onClose(): void;
}) {
  useInterfaceLanguage();
  const [issuing, setIssuing] = useState(false);
  const installed = entry.kind !== 'embedded';
  const installationId = installed ? entry.installationId : entry.serviceKey;
  const packageKey = installed ? entry.packageKey : entry.serviceKey;
  const installation = useManagedInstallation(installed ? packageKey : '', installationId);
  const observed = installation.data?.installations[0]?.installation.observedState;
  const active =
    entry.kind === 'embedded' ||
    (entry.kind === 'connection' ? entry.connected : observed === 'active');
  const status =
    entry.kind === 'connection'
      ? copy(active ? '已连接' : '未连接')
      : entry.kind === 'embedded'
        ? copy('已启用')
        : observed && pluginStatusLabels[observed];
  const version = installed ? entry.packageSource?.version : entry.version;
  const mark = serviceMark(entry);
  const tabs = [];
  if (local && entry.kind !== 'connection') {
    tabs.push({
      key: 'clients',
      label: copy('客户端授权'),
      children: (
        <PluginMcpSharing
          drawer
          installationId={installationId}
          packageKey={packageKey}
          ownerKey={ownerKey}
          onIssuing={setIssuing}
          onComplete={onClose}
        />
      )
    });
  }
  if (installed) {
    tabs.push({
      key: 'settings',
      label: copy(entry.kind === 'connection' ? '连接设置' : '服务设置'),
      disabled: issuing,
      children: (
        <StandardPluginManagement
          packageKey={packageKey}
          installationId={installationId}
          registrySettings={{ publisher: entry.packageSource?.publisher }}
          memoryConnection={entry.kind === 'connection' && !!entry.memoryLibrary}
          connectionOnly={
            entry.kind === 'connection' && /^custom-mcp-[a-f0-9]{40}$/.test(packageKey)
          }
        />
      )
    });
  }
  return (
    <Drawer
      open
      overlaySize="standard"
      rootClassName="mcp-service-drawer"
      classNames={{ header: 'mcp-drawer-header', body: 'mcp-drawer-body' }}
      onClose={() => {
        if (!issuing) onClose();
      }}
      closable={{ placement: 'end', disabled: issuing }}
      keyboard={!issuing}
      mask={{ closable: !issuing }}
      title={
        <div className="mcp-drawer-heading">
          <img alt="" src={capabilityMarks[mark] ?? capabilityMarks.mcp} />
          <div>
            <ServiceTitle role={entry.role} name={name} />
            <div className="mcp-drawer-meta">
              {status && (
                <Tag variant="filled" color={active ? 'success' : 'default'}>
                  {status}
                </Tag>
              )}
              <span>
                {copy(
                  installed ? (entry.kind === 'connection' ? '已安装组件' : '宿主插件') : '宿主内嵌'
                )}
              </span>
              {version && <span>· {version.startsWith('v') ? version : 'v' + version}</span>}
            </div>
          </div>
        </div>
      }
    >
      <InlineTabs
        className={tabs.length === 1 ? 'mcp-drawer-tabs mcp-single-pane' : 'mcp-drawer-tabs'}
        classNames={{ header: 'mcp-tabs-nav', body: 'mcp-tabs-body', content: 'mcp-tabs-pane' }}
        items={tabs}
      />
    </Drawer>
  );
}
