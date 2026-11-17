import { useAuth } from '@keeco/shared/auth';
import { FrameworkSkillDisclosure } from './FrameworkSkills';
import { Link } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import { PluginDetailLayout } from '@keeco/components/advanced/market/PluginDetailLayout';
import { SpectrumIcon } from '@keeco/shared/icons/SpectrumIcon';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { CapabilitySourceTag } from './CapabilitySourceTag';
import { PluginMemberContent } from './PluginMemberList';
import { ServiceRoles, packageServiceMark } from './McpServiceDrawer';
import { capabilityMarks } from '@keeco/shared/assets/logos/capabilities';
import { PluginMcpAccessSummary } from './PluginMcpAccessSummary';
import { PluginMcpSharing } from './PluginMcpSharing';
import { PluginCatalogStatus } from './PluginCatalogStatus';
import { catalogCopy } from '../workspace/capabilitySections';
import type { InventoryRow } from './capabilityInventory';

export function CapabilityMemberMark({ category }: { category: 'skills' | 'mcp' }) {
  return (
    <SpectrumIcon
      className="capability-mark"
      name={category === 'skills' ? 'skill' : 'mcp'}
      size={32}
      fitArtwork
    />
  );
}

export function CapabilityMemberRecord({
  category,
  row,
  onBack,
  onManage,
  onInstall,
  busy
}: {
  category: 'skills' | 'mcp';
  row: InventoryRow;
  busy: boolean;
  onBack(): void;
  onManage(): void;
  onInstall(): void;
}) {
  const { member, pkg, installationId } = row;
  const { user } = useAuth();
  const component =
    category === 'skills' &&
    member &&
    pkg.components.find(
      (entry) =>
        entry.kind === 'agent-skill' && (entry.id === member.key || entry.name === member.key)
    );
  const linkedComponent =
    component ||
    (category === 'skills' && member?.linkComponent
      ? { id: member.linkComponent, name: member.key, kind: 'agent-skill' }
      : undefined);
  return (
    <div className="plugin-record">
      <PluginDetailLayout
        name={row.name}
        resourceKind={category === 'skills' ? 'skill' : 'mcp'}
        description={row.summary}
        publisher={
          <>
            {row.slug && row.slug !== row.name && (
              <code className="capability-member-slug">{row.slug}</code>
            )}
            <CapabilitySourceTag source={row.source} to={row.sourceHref} />
          </>
        }
        icon={
          category === 'mcp' ? (
            <img
              className="capability-mark"
              alt=""
              src={
                capabilityMarks[pkg.hostKey ?? pkg.builtin ?? packageServiceMark(pkg.packageKey)] ??
                capabilityMarks.mcp
              }
            />
          ) : (
            <CapabilityMemberMark category={category} />
          )
        }
        onBack={onBack}
        backLabel={copy(catalogCopy[category].back)}
        backInlineLabel={copy(catalogCopy[category].name)}
        titleTags={
          <>
            {category === 'mcp' && <ServiceRoles role={member ? 'client' : 'server'} />}
            <PluginCatalogStatus state={row.state} />
          </>
        }
        facts={pkg.originalVersion ? [{ label: copy('插件版本'), value: pkg.originalVersion }] : []}
        actions={
          installationId ? (
            <Button onClick={onManage}>{copy('管理插件')}</Button>
          ) : (
            <Button type="primary" disabled={busy} onClick={onInstall}>
              {copy('安装插件')}
            </Button>
          )
        }
        sections={[
          {
            key: category,
            children:
              category === 'skills' && member ? (
                <PluginMemberContent member={member} pkg={pkg} kind="skill" />
              ) : member ? (
                <PluginMcpAccessSummary
                  servers={[{ key: member.key, name: row.name }]}
                  installationIds={installationId ? [installationId] : []}
                  digest={pkg.digest}
                />
              ) : (
                installationId && (
                  <PluginMcpSharing
                    readOnly
                    installationId={installationId}
                    packageKey={pkg.packageKey}
                  />
                )
              )
          },
          ...(linkedComponent && pkg.packageId && user?.kind === 'local-owner'
            ? [
                {
                  key: 'frameworks',
                  children: (
                    <FrameworkSkillDisclosure
                      owner={`local-owner:${user.ownerId}`}
                      initiallyOpen={false}
                      detail={{ packageId: pkg.packageId, components: [linkedComponent] }}
                    />
                  )
                }
              ]
            : [])
        ]}
      />
    </div>
  );
}

export function CapabilityMemberSection({
  rows,
  category,
  heading,
  href,
  context
}: {
  rows: InventoryRow[];
  category: 'skills' | 'mcp';
  heading: string;
  href(row: InventoryRow): string;
  context(key: string): { pluginFocus: string; pluginScroll: number };
}) {
  return (
    <section className="application-catalog-group">
      <h2>{heading}</h2>
      <ul className="application-list">
        {rows.map((row) => (
          <li className="application-row capability-source-card" key={row.key}>
            <Link
              className="application-row-main"
              data-plugin-key={row.key}
              to={href(row)}
              state={context(row.key)}
            >
              <span className="application-row-mark" aria-hidden>
                <CapabilityMemberMark category={category} />
              </span>
              <span className="application-row-copy">
                <span className="application-row-title">
                  <strong>{row.name}</strong>
                  <PluginCatalogStatus state={row.state} />
                </span>
                {row.slug && row.slug !== row.name && (
                  <code className="capability-member-slug">{row.slug}</code>
                )}
                {row.summary && <span className="plugin-card-summary">{row.summary}</span>}
              </span>
            </Link>
            <CapabilitySourceTag source={row.source} to={row.sourceHref} />
          </li>
        ))}
      </ul>
    </section>
  );
}
