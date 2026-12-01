import type {
  CatalogDetailContext,
  CatalogDetailProvider
} from '@keeco/shared/pluginUI/catalogDetail';
import { hasMobileNativeCarrier } from '@keeco/shared/api/mobileNativeTransport';
import { isLinkeeMemRegistration } from '@keeco/plugins/memory/public';
import { MemoryCoreServer } from './MemoryCoreServer';
import { MemoryPluginOverview } from './MemoryPluginOverview';

export function memoryOwnsCatalogLifecycle(pkg: Pick<CatalogDetailContext['pkg'], 'builtin'>) {
  return pkg.builtin === 'memory';
}

export const memoryCatalogDetail: CatalogDetailProvider = ({
  pkg,
  serverIds,
  matchingIds,
  installed,
  management,
  busy,
  onManage
}) => {
  const representedServers = hasMobileNativeCarrier()
    ? []
    : serverIds.filter((id) => isLinkeeMemRegistration(pkg.packageKey, id));
  if (memoryOwnsCatalogLifecycle(pkg))
    return {
      accountLayout: true,
      ownsLifecycle: true,
      hideSkills: true,
      body: <MemoryCoreServer active={pkg.runtimeControl?.active} busy={busy} />,
      representedServers,
      primarySections: ['shared-mcp']
    };
  if (!representedServers.length) return;
  return {
    accountLayout: true,
    hideSkills: true,
    representedServers,
    sections: management
      ? []
      : [
          {
            key: 'memory-workspace',
            children: (
              <MemoryPluginOverview
                digest={pkg.digest}
                installationIds={matchingIds}
                installed={installed}
                onManage={onManage}
                busy={busy}
              />
            )
          }
        ],
    primarySections: ['shared-mcp', 'memory-workspace']
  };
};
