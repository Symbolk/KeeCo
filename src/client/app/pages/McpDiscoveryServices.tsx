import { PluginMemberTags } from './PluginMemberTags';
import {
  CapabilityList,
  CapabilityListItem
} from '@keeco/components/advanced/market/CapabilityList';
import type { ReactNode } from 'react';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { ServiceRoles } from './McpServiceDrawer';
import { PluginCatalogStatus } from './PluginCatalogStatus';
import type { InventoryRow } from './capabilityInventory';

export function McpDiscoveryServices({
  rows,
  heading,
  href,
  context,
  filter
}: {
  rows: InventoryRow[];
  heading: string;
  href(row: InventoryRow): string;
  context(key: string): { pluginFocus: string; pluginScroll: number };
  filter?: ReactNode;
}) {
  return (
    <CapabilityList
      title={heading}
      controls={
        <>
          <span className="mcp-services-count">
            {copy('共 {{count}} 项', { count: rows.length })}
          </span>
          {filter}
        </>
      }
    >
      {rows.map((row) => {
        const { pkg, member } = row;
        return (
          <CapabilityListItem
            key={row.key}
            name={row.name}
            icon={<CapabilityCatalogMark category="mcp" src={member?.icon ?? pkg.icon} />}
            focusKey={row.key}
            link={{ to: href(row), state: context(row.key) }}
            meta={row.member?.localizedTags && <PluginMemberTags tags={row.member.localizedTags} />}
            identifier={row.slug !== row.name ? row.slug : undefined}
            description={row.summary}
            status={
              <>
                <ServiceRoles role={member ? 'client' : 'server'} />
                <PluginCatalogStatus state={row.state} />
              </>
            }
          />
        );
      })}
    </CapabilityList>
  );
}
