import type {
  CatalogConnectionPresentation,
  CatalogMcpPresentation
} from '@keeco/shared/pluginUI/catalogManagement';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { MemoryConnectionPanel } from './MemoryConnectionPanel';
import { MemoryLibraryTools } from './MemoryLibraryTools';
import { isLinkeeMemRegistration, memoryManagement, linkeeMemWorkspaceHref } from '../public';

export const memoryConnectionPresentation: CatalogConnectionPresentation = {
  key: 'memory',
  ownApprovals: true,
  refreshKeys: [['linkeemem-server']],
  render({
    snapshot: row,
    componentId,
    approvalReady,
    currentApproval,
    editor,
    failures,
    describeFailure,
    revoke,
    busy,
    actionError,
    act
  }) {
    const declared = row.revision.components.find(
      (c) =>
        c.kind === 'mcp-server' &&
        (!componentId || c.id === componentId) &&
        isLinkeeMemRegistration(row.revision.packageKey, c.id)
    );
    const component =
      declared && row.memoryEndpoint
        ? {
            ...declared,
            descriptor: {
              ...declared.descriptor,
              config: { ...declared.descriptor.config, url: row.memoryEndpoint }
            }
          }
        : declared;
    if (!component?.descriptor.config?.url) return null;
    if (!approvalReady) return editor(component, true);
    const approval = currentApproval(component);
    const serviceIssue = failures.find((item) => item.componentId === component.id)?.failure;
    const issue = serviceIssue ?? row.installation.lastError;
    return (
      <MemoryConnectionPanel
        key={row.installation.id + ':' + (approval?.revision ?? 0)}
        status={row.installation.observedState}
        phase={row.control.phase}
        version={row.revision.originalVersion}
        endpoint={component.descriptor.config.url}
        approval={approval}
        serviceIssue={serviceIssue}
        diagnosis={issue ? describeFailure(issue) : undefined}
        revoke={approval && revoke(component, approval)}
        actionError={actionError}
        busy={busy}
        act={act}
      >
        {editor(component, true)}
      </MemoryConnectionPanel>
    );
  }
};
export function memoryMcpPresentation(
  packageKey: string,
  componentId: string
): CatalogMcpPresentation | undefined {
  if (!isLinkeeMemRegistration(packageKey, componentId)) return undefined;
  return {
    defaultCredentialMethod: 'bearer',
    tools: ({ active, approval }) =>
      active && approval?.status === 'approved' && !!approval.tools.length ? (
        <>
          <p>{interfaceCopy('在会话的插件列表中选择这个记忆库，即可使用已连接的工具。')}</p>
          <MemoryLibraryTools tools={approval.tools} />
        </>
      ) : null
  };
}
export function memoryCatalogConnection(packageKey: string, componentId: string) {
  return isLinkeeMemRegistration(packageKey, componentId)
    ? memoryConnectionPresentation
    : undefined;
}
export function memoryMemberIdentity(
  pkg: { packageKey: string; builtin?: string },
  installation?: { memoryEndpoint?: string }
) {
  return {
    ...(installation?.memoryEndpoint && pkg.packageKey !== 'linkeemem'
      ? { alias: { packageKey: 'linkeemem', name: 'LinkeeMem' } }
      : {}),
    ...(pkg.builtin === 'memory'
      ? { embeddedService: memoryManagement.key, embedded: !installation?.memoryEndpoint }
      : {})
  };
}
export function memoryCatalogSelection(
  requested: string | null,
  panel: string | null,
  installationId: string | null,
  installations: readonly {
    memoryEndpoint?: string;
    installation: { id: string };
    revision: { packageKey: string };
  }[]
) {
  const client = installations.find(
    (row) => row.memoryEndpoint && row.revision.packageKey !== 'linkeemem'
  );
  return panel === 'mcp' &&
    requested === 'linkeemem' &&
    client &&
    installationId === client.installation.id
    ? client.revision.packageKey
    : !panel && client && requested === client.revision.packageKey
      ? 'linkeemem'
      : requested;
}
export function memoryRegistryWorkspace(entry: {
  kind: string;
  memoryLibrary?: boolean;
  installationId?: string;
}) {
  return entry.kind === 'connection' && entry.memoryLibrary
    ? linkeeMemWorkspaceHref(entry.installationId)
    : undefined;
}

export function memoryHiddenCatalogPackages(
  installations: readonly { memoryEndpoint?: string; revision: { packageKey: string } }[]
) {
  const client = installations.find(
    (row) => row.memoryEndpoint && row.revision.packageKey !== 'linkeemem'
  );
  return client ? [client.revision.packageKey] : [];
}

export function memoryCatalogRefreshKeys(pkg?: {
  builtin?: string;
}): readonly (readonly unknown[])[] {
  return pkg?.builtin === 'memory' ? [['linkeemem-server']] : [];
}
