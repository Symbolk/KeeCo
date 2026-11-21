import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { Badge } from '@keeco/components/basic';
import { SidebarLink } from '@keeco/components/advanced/SidebarNavigation';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { marketPluginsPath } from '@keeco/shared/menu/marketRoutes';

import type { LinkProps } from 'react-router-dom';

/** Categories live inside the capability workspace, never in a hover flyout. */
export function WorkspaceCapabilityMenu({
  active,
  updateCount = 0,
  to = marketPluginsPath,
  state
}: {
  active: boolean;
  updateCount?: number;
  to?: LinkProps['to'];
  state?: LinkProps['state'];
}) {
  useInterfaceLanguage();
  return (
    <SidebarLink
      kind="rail"
      to={to}
      state={state}
      aria-label={interfaceCopy('能力')}
      aria-current={active ? 'page' : undefined}
    >
      <Badge
        count={updateCount}
        size="small"
        title={
          updateCount ? interfaceCopy('{{count}} 个插件可更新', { count: updateCount }) : undefined
        }
      >
        <spectrumIcons.application size={24} aria-hidden />
      </Badge>
      <span>{interfaceCopy('能力')}</span>
    </SidebarLink>
  );
}
