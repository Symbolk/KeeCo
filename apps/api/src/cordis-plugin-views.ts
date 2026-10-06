import type { AgentPluginView } from '@keeco/agent-platform';
import { cordisDisplayDocument, type CordisPluginDocument } from './cordis-plugin-catalog.js';
import { OFFICE_PACKAGE_KEY } from './first-party-office-package.js';

export type CordisCatalogReader = (actor: {
  tenantId: string;
  userId: string;
}) => Promise<readonly CordisPluginDocument[]>;
export const cordisIdentity = (document: CordisPluginDocument) =>
  `cordis:${document.product.sourceNamespace}:${document.product.packageKey}${document.native ? `:${document.native.installationId}` : ''}`;

/** Only the Office Cordis owner and native Cordis entries have business
 * projections here. A generic protocol record never becomes a plugin. */
export function cordisExecutionView(
  document: CordisPluginDocument,
  views: readonly AgentPluginView[]
) {
  const key =
    document.product.sourceNamespace === 'bundled' && document.product.packageKey === 'office'
      ? OFFICE_PACKAGE_KEY
      : document.product.distributionSource !== 'bundled'
        ? document.product.packageKey
        : null;
  return document.context.health === 'available' && key
    ? views.find(
        (view) =>
          (document.native
            ? view.installationHandle === document.native.installationId
            : view.pluginKey === key) && view.protocol === 'builtin'
      )
    : undefined;
}

export function cordisSessionItems(
  documents: readonly CordisPluginDocument[],
  views: readonly AgentPluginView[] = []
) {
  return documents.map((document) => {
    const execution = cordisExecutionView(document, views);
    const ready = document.context.health === 'available';
    const required = document.context.configuration === 'required';
    return {
      id: execution?.pluginKey ?? cordisIdentity(document),
      cordisIdentity: cordisIdentity(document),
      installationHandle: document.native?.installationId ?? execution?.installationHandle,
      ...(document.native
        ? {
            installationControlVersion:
              document.native.effectiveVersion ?? document.native.controlVersion
          }
        : {}),
      ...(document.native ? { configurationScope: 'tenant' as const } : {}),
      packageKey: document.product.packageKey,
      pluginKey: execution?.pluginKey ?? document.product.packageKey,
      contract: execution ? 'harness.tool.v1' : 'cordis.service',
      category: execution ? 'tool' : 'runtime',
      name: document.product.name,
      summary: document.product.summary,
      providerName: document.product.publisher,
      availability: ready ? ('ready' as const) : ('unavailable' as const),
      configurationRequired: required,
      configurationStatus: document.native
        ? document.native.desiredState === 'enabled'
          ? ('active' as const)
          : ('disabled' as const)
        : required
          ? ('unconfigured' as const)
          : ('not_required' as const),
      configurationSource: document.native ? ('tenant' as const) : ('none' as const),
      configurationRevision: execution?.projectionDigest ?? document.release?.releaseDigest ?? '',
      selectable: !!execution,
      removable: false,
      statusDetail: execution
        ? '已就绪；默认会话可选择具体工具，Agent 和工作流按已发布授权执行。'
        : ready
          ? '已由 Cordis 装载；由运行组合管理，不能作为工具手动添加或移除。'
          : 'Cordis 条目已声明，当前尚未装载。',
      abilities:
        execution?.operations.map((id) => ({
          id,
          kind: 'tool' as const,
          effect: 'execute' as const
        })) ?? [],
      surfaces: []
    };
  });
}

/** Browse rows deliberately have no provider digests/operations. The existing
 * authoring contract must never confuse an informational Fiber with a grant. */
export function cordisAgentItems(
  documents: readonly CordisPluginDocument[],
  views: readonly AgentPluginView[]
) {
  return documents.map((document) => {
    const execution = cordisExecutionView(document, views);
    return execution
      ? { ...execution, cordisIdentity: cordisIdentity(document), selectable: true }
      : {
          installationHandle: '',
          packageKey: document.product.packageKey,
          packageVersion: document.release?.version ?? '',
          pluginKey: cordisIdentity(document),
          displayName: document.product.name,
          description: document.product.summary,
          projectionDigest: '',
          policyReceiptDigest: '',
          componentKey: document.product.packageKey,
          componentKind: 'builtin',
          definitionRevisionDigest: '',
          interfaceSchemaDigest: '',
          operations: [],
          protocol: 'builtin',
          cordisIdentity: cordisIdentity(document),
          selectable: false
        };
  });
}

/** Run snapshots retain their exact sealed pins. Current metadata never
 * claims infrastructure was part of a historical execution closure. */
export function cordisSealedItems<
  T extends { installationHandle?: string; packageKey?: string; pluginKey?: string }
>(sealed: readonly T[], current: ReturnType<typeof cordisSessionItems>) {
  return sealed.flatMap((pin) => {
    const live = current.find(
      (item) =>
        (!!pin.installationHandle && item.installationHandle === pin.installationHandle) ||
        item.pluginKey === pin.pluginKey ||
        item.packageKey === pin.packageKey ||
        (item.packageKey === 'office' &&
          (pin.packageKey === OFFICE_PACKAGE_KEY || pin.packageKey === 'keeco.office'))
    );
    if (!live) return [];
    return [
      {
        ...live,
        ...pin,
        name: live.name,
        summary: live.summary,
        providerName: live.providerName,
        cordisIdentity: live.cordisIdentity,
        contract: live.contract,
        availability: 'unavailable' as const,
        selectable: false,
        removable: false,
        statusDetail: '本轮已密封的 Cordis 插件；每次执行重新核验授权和安装代次。'
      }
    ];
  });
}

/** Compatibility installed-package view. Handles beginning with `cordis:`
 * identify composition-owned Fibers, not mutable DB installations. */
export function cordisInstalledPackage(document: CordisPluginDocument, tenantId: string) {
  const handle = cordisIdentity(document);
  return {
    installationHandle: document.native?.installationId ?? handle,
    operationHandle: '',
    managedBy: document.native ? 'cordis-native' : 'composition',
    ...(document.native ? { native: document.native } : {}),
    cordisDocument: cordisDisplayDocument(document),
    scope: { kind: 'tenant', tenantHandle: tenantId },
    installationState: document.context.installation,
    pluginKey: document.product.packageKey,
    pluginVersion: document.release?.version ?? '',
    name: document.product.name,
    displayName: document.product.name,
    description: document.product.summary,
    category: 'Cordis',
    developer: { name: document.product.publisher },
    pluginCount: 1,
    manifest: { entries: [{ name: document.product.packageKey }], cordis: true },
    manifestDigest: document.release?.releaseDigest ?? '',
    evidence: {
      releaseHandle: handle,
      managementReason:
        'Cordis 装配由运行组合或原生安装治理接口管理；此兼容视图不授予旧协议生命周期操作。'
    },
    activation: {
      status: document.context.health === 'available' ? 'active' : 'unavailable',
      plugins: [
        {
          key: document.product.packageKey,
          contract: 'cordis.service',
          operations: [],
          implementation: 'resource',
          policy: { defaultApproval: 'deny', operations: [] }
        }
      ]
    },
    createdBy: '',
    createdAt: document.release?.publishedAt ?? '1970-01-01T00:00:00.000Z'
  };
}
