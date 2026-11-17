import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { packageServiceMark, ServiceTitle } from './McpServiceDrawer';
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
    <section className="mcp-discovery-services" aria-labelledby="mcp-services-heading">
      <header>
        <h2 id="mcp-services-heading">{heading}</h2>
        <span className="mcp-services-count">
          {copy('共 {{count}} 项', { count: rows.length })}
        </span>
        {filter}
      </header>
      {rows.length > 0 && (
        <ul className="mcp-discovery-list">
          {rows.map((row) => {
            const { pkg, member } = row;
            const mark = pkg.hostKey ?? pkg.builtin ?? packageServiceMark(pkg.packageKey);
            return (
              <li key={row.key}>
                <Link
                  to={href(row)}
                  state={context(row.key)}
                  data-plugin-key={row.key}
                  className="mcp-discovery-service"
                >
                  <img src={capabilityMarks[mark] ?? capabilityMarks.mcp} alt="" />
                  <span className="mcp-discovery-identity">
                    <ServiceTitle name={row.name} role={member ? 'client' : 'server'} />
                    {row.slug && row.slug !== row.name && (
                      <code className="mcp-discovery-description">{row.slug}</code>
                    )}
                    {row.summary && (
                      <span className="mcp-discovery-description">{row.summary}</span>
                    )}
                  </span>
                  <PluginCatalogStatus state={row.state} />
                </Link>
                <Link
                  className="mcp-discovery-source"
                  to={row.sourceHref}
                  aria-label={copy('来源 {{source}}', { source: row.source })}
                >
                  <span>
                    {copy('来源 {{source}}', { source: row.source })}{' '}
                    <ArrowUpRight size={13} aria-hidden />
                  </span>
                  <code>{pkg.packageKey}</code>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
