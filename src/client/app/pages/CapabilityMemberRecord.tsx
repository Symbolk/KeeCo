import { PluginMemberTags } from './PluginMemberTags';
import {
  CapabilityList,
  CapabilityListItem
} from '@keeco/components/advanced/market/CapabilityList';
import { PluginDetailLayout } from '@keeco/components/advanced/market/PluginDetailLayout';
import { Button } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';
import { CapabilitySourceTag } from './CapabilitySourceTag';
import { FrameworkSkills } from './FrameworkSkills';
import { PluginCatalogStatus } from './PluginCatalogStatus';
import { PluginMemberContent } from './PluginMemberList';
import { StandardPluginManagement } from './StandardPluginManagement';
import type { InventoryRow } from './capabilityInventory';

export function StandaloneSkillRecord({
  row,
  onBack,
  onInstall,
  busy
}: {
  row: InventoryRow;
  onBack(): void;
  onInstall(): void;
  busy: boolean;
}) {
  const { member, pkg, installationId } = row;
  const { user } = useAuth();
  if (!member) return null;
  return (
    <div className="plugin-record">
      <PluginDetailLayout
        name={row.name}
        resourceKind="skill"
        description={row.summary}
        publisher={
          row.sourceHref.startsWith('/market/skills') ? (
            <CapabilitySourceTag source={row.source} to={row.sourceHref} />
          ) : (
            row.source
          )
        }
        icon={<CapabilityCatalogMark category="skills" src={member.icon ?? pkg.icon} />}
        onBack={onBack}
        backLabel={copy('返回技能目录')}
        backInlineLabel={copy('技能')}
        titleTags={
          <>
            <PluginCatalogStatus state={row.state} />
            <PluginMemberTags tags={member.localizedTags} />
          </>
        }
        facts={pkg.originalVersion ? [{ label: copy('版本'), value: pkg.originalVersion }] : []}
        actions={
          !installationId && (
            <Button disabled={busy} onClick={onInstall}>
              {copy('安装')}
            </Button>
          )
        }
      >
        <PluginMemberContent member={member} pkg={pkg} kind="skill" />
        {user?.kind === 'local-owner' && (
          <FrameworkSkills
            owner={'local-owner:' + user.ownerId}
            detail={{
              packageId: pkg.packageId,
              components: pkg.components.filter(
                (c) => c.id === member.key || c.name === member.key || c.id === member.linkComponent
              )
            }}
          />
        )}
        {installationId && (
          <StandardPluginManagement
            packageKey={pkg.packageKey}
            installationId={installationId}
            digest={pkg.digest}
            showConnectionEditors={false}
          />
        )}
      </PluginDetailLayout>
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
    <CapabilityList title={heading}>
      {rows.map((row) => (
        <CapabilityListItem
          key={row.key}
          name={row.name}
          icon={
            <CapabilityCatalogMark category={category} src={row.member?.icon ?? row.pkg.icon} />
          }
          link={{ to: href(row), state: context(row.key) }}
          meta={row.member?.localizedTags && <PluginMemberTags tags={row.member.localizedTags} />}
          focusKey={row.key}
          status={<PluginCatalogStatus state={row.state} />}
          identifier={row.slug !== row.name ? row.slug : undefined}
          description={row.summary}
          source={
            row.standaloneSkill && !row.sourceHref.startsWith('/market/skills') ? (
              row.source
            ) : (
              <CapabilitySourceTag source={row.source} to={row.sourceHref} />
            )
          }
        />
      ))}
    </CapabilityList>
  );
}
