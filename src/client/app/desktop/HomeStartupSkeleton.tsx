import { LoadingLogo } from '@keeco/components/basic/LoadingLogo';
import { CapabilityListSkeleton } from '@keeco/components/advanced/market/CapabilityList';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useHomeDisplayMode } from '@keeco/shared/systemAppearance/homeDisplayMode';
import './HomeStartupSkeleton.css';

export function HomeStartupSkeleton({
  compact,
  historyWidth,
  subjectId
}: {
  compact: boolean;
  historyWidth?: number | undefined;
  subjectId?: string | undefined;
}) {
  useInterfaceLanguage();
  const [displayMode] = useHomeDisplayMode(subjectId);
  const label = interfaceCopy('加载中');
  return (
    <div className="home-startup" data-compact={compact || undefined}>
      {!compact && <div className="home-startup-rail" aria-hidden="true" />}
      {historyWidth !== undefined && (
        <div
          className="home-startup-history"
          style={{ inlineSize: historyWidth }}
          aria-hidden="true"
        >
          <div className="home-startup-new" />
          <div className="home-startup-rows">
            <span />
            <span />
            <span />
            <span />
          </div>
        </div>
      )}
      <div className="home-startup-main">
        {compact && (
          <div className="home-startup-mobile-header" aria-hidden="true">
            <span />
            <span />
          </div>
        )}
        <div className="home-startup-welcome">
          <div className="home-startup-title" aria-hidden="true" />
          <div className="home-startup-shortcuts">
            <CapabilityListSkeleton
              decorative
              label={label}
              layout={displayMode === 'list' ? 'list' : 'grid'}
              fullWidth={compact}
              count={compact ? 1 : 2}
            />
          </div>
        </div>
        <div className="home-startup-composer" aria-hidden="true">
          <span className="home-startup-input" />
          <span className="home-startup-send" />
        </div>
      </div>
      <div className="home-startup-status" role="status" aria-label={label}>
        <LoadingLogo size={40} />
        <div className="home-startup-lights" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </div>
    </div>
  );
}
