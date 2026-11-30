import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useState } from 'react';
import { ArrowDownToLine } from 'lucide-react';
import { desktopDownloadRoot } from '@keeco/contracts/download-publisher';
import { MobileDownloadCode } from '../components/MobileDownloadCode';
import { SidebarLink, SidebarMenuButton } from '@keeco/components/advanced/SidebarNavigation';
import { NavigationIcon } from '@keeco/shared/icons/NavigationIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { mobileReleaseUrl } from '../../shared/host/desktopDownloads';
import { readHostBridge } from '../../shared/host/hostBridge';
import { useApplicationDownloads } from '../../shared/host/useApplicationDownloads';
import {
  downloadArchLabel,
  DownloadPlatformIcon,
  downloadPlatformNames
} from '../components/DownloadPlatformIcon';
import { AccountSubmenu } from './AccountSubmenu';

export function WorkspaceApplicationMenu() {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  return (
    <AccountSubmenu
      label={interfaceCopy('应用程序')}
      icon={<NavigationIcon name="applications" active={open} />}
      open={open}
      onOpenChange={setOpen}
    >
      <PlatformMenu />
    </AccountSubmenu>
  );
}

function PlatformMenu() {
  const desktop = Boolean(readHostBridge());
  const { publisher, downloads, loading, failed, retry } = useApplicationDownloads(!desktop);
  const [active, setActive] = useState<'android' | 'ios' | null>(null);
  return (
    <>
      {(!desktop || !publisher) && loading && (
        <StatusNotice as="p" tone="loading" className="workspace-download-status" role="status">
          {interfaceCopy('正在获取可用版本…')}
        </StatusNotice>
      )}
      {failed && (
        <>
          <StatusNotice as="p" tone="warning" className="workspace-download-status" role="alert">
            {interfaceCopy('暂时无法获取下载链接。')}
          </StatusNotice>
          <SidebarMenuButton
            role="menuitem"
            onClick={(event) => {
              event.currentTarget.closest<HTMLElement>('[role="menu"]')?.focus();
              retry();
            }}
          >
            {interfaceCopy('重试')}
          </SidebarMenuButton>
          {!desktop && publisher && (
            <SidebarLink
              kind="menu"
              role="menuitem"
              to={desktopDownloadRoot(publisher)}
              target="_blank"
              rel="noreferrer"
            >
              {interfaceCopy('下载目录')}
            </SidebarLink>
          )}
        </>
      )}
      {!desktop &&
        (['win32', 'darwin', 'linux'] as const).map((platform) => {
          const packages = downloads.filter((item) => item.platform === platform);
          if (!packages.length && !loading && !failed)
            return <UnavailablePlatform key={platform} platform={platform} />;
          return packages.map((item) => {
            const name = `${downloadPlatformNames[platform]} ${downloadArchLabel(item)}`;
            return (
              <SidebarMenuButton
                key={`${platform}-${item.arch}`}
                role="menuitem"
                href={item.url}
                download
                target="_blank"
                rel="noreferrer"
                aria-label={interfaceCopy('下载 {{v0}}', { v0: name })}
              >
                <DownloadPlatformIcon
                  platform={platform}
                  className="workspace-download-platform-icon"
                />
                <span>{name}</span>
                <ArrowDownToLine size={16} aria-hidden className="workspace-download-action-icon" />
              </SidebarMenuButton>
            );
          });
        })}
      {(['android', 'ios'] as const).map((platform) => {
        if (!publisher?.mobilePlatforms.includes(platform))
          return !publisher && (loading || failed) ? null : (
            <UnavailablePlatform key={platform} platform={platform} />
          );
        return (
          <AccountSubmenu
            key={platform}
            label={downloadPlatformNames[platform]}
            icon={
              <DownloadPlatformIcon
                platform={platform}
                className="workspace-download-platform-icon"
              />
            }
            open={active === platform}
            onOpenChange={(open) =>
              setActive((current) => (open ? platform : current === platform ? null : current))
            }
          >
            <MobileDownloadCode
              platform={platform}
              url={mobileReleaseUrl(publisher, platform)}
              size={148}
              menuItem
            />
          </AccountSubmenu>
        );
      })}
    </>
  );
}

function UnavailablePlatform({ platform }: { platform: keyof typeof downloadPlatformNames }) {
  return (
    <SidebarMenuButton role="menuitem" disabled>
      <DownloadPlatformIcon platform={platform} className="workspace-download-platform-icon" />
      <span>{downloadPlatformNames[platform]}</span>
      <small className="workspace-download-unavailable">{interfaceCopy('暂未提供')}</small>
    </SidebarMenuButton>
  );
}
