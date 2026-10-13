import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useState } from 'react';
import type { Location } from 'react-router-dom';
import { SystemCard } from '@keeco/components/basic/SystemCard';
import { WindowControls } from '@keeco/components/advanced/WindowControls';
import { useDesktopStyle } from '../../shared/systemAppearance/preferences';
import { menuApplicationById } from '../../shared/menu/registry';
import { resolveManagementRoute } from '../../shared/menu/resolve';
import { ApplicationGlyph, type DesktopApplication } from './applications';
import './MinimizedApplicationCard.css';

const settingsPages: Record<string, string> = {
  appearance: '外观',
  collaboration: '任务偏好',
  preferences: '任务偏好',
  voice: '语音输入',
  advanced: '高级设置',
  account: '账号与安全',
  about: '关于'
};

/** The card references a retained application window; it never opens a second instance. */
export function MinimizedApplicationCard({
  application,
  location,
  hasUnsavedChanges,
  onRestore,
  onClose
}: {
  application: DesktopApplication;
  location: Location;
  hasUnsavedChanges: boolean;
  onRestore: () => void;
  onClose: () => void;
}) {
  const { style } = useDesktopStyle();
  const [collapsed, setCollapsed] = useState(false);
  const resolution = resolveManagementRoute(location.pathname);
  const page =
    resolution &&
    menuApplicationById(resolution.applicationId)?.pages.find(
      (item) => item.id === resolution.pageId
    );
  const settingsPage =
    application.id === 'settings'
      ? (settingsPages[new URLSearchParams(location.search).get('section') ?? 'appearance'] ??
        '外观')
      : undefined;
  const controls = (
    <WindowControls
      style={style}
      closeLabel={`关闭${application.name}卡片`}
      minimizeLabel={`${collapsed ? '展开' : '收起'}${application.name}卡片`}
      maximizeLabel={`恢复${application.name}窗口`}
      collapsed={collapsed}
      onClose={onClose}
      onMinimize={() => setCollapsed((value) => !value)}
      onMaximize={onRestore}
    />
  );
  return (
    <SystemCard
      title={application.name}
      aria-label={`${application.name}最小化卡片`}
      aria-labelledby={undefined}
      className={`os-card os-window desktop-minimized-card${collapsed ? ' is-collapsed' : ''}`}
      data-application-id={application.id}
      headerStart={style === 'macos' ? controls : undefined}
      icon={<ApplicationGlyph application={application} />}
      action={style !== 'macos' ? controls : undefined}
      headingClassName="os-card-heading"
      bodyClassName="os-card-content"
    >
      <ControlButton
        className="desktop-minimized-restore"
        onClick={onRestore}
        aria-label={`继续使用${application.name}`}
      >
        <strong>{page?.label ?? settingsPage ?? application.description}</strong>
        <span>{hasUnsavedChanges ? '有未保存内容' : '当前页面已保留'}</span>
        <span className="desktop-minimized-action">继续工作 →</span>
      </ControlButton>
    </SystemCard>
  );
}
