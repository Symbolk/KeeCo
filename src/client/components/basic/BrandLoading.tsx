import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { HTMLAttributes } from 'react';
import { resolveBrandingAsset, useBranding } from '../../shared/branding';
import './BrandLoading.css';

export interface BrandLoadingProps extends HTMLAttributes<HTMLDivElement> {
  /** Optional status copy under the logo. */
  tip?: string;
  /** `page` fills the viewport; `inline` stays compact for cards/panels. */
  variant?: 'page' | 'inline';
  /** Hide the logo when the surrounding surface already shows branding. */
  showLogo?: boolean;
  label?: string;
}

/**
 * Calm brand loading state used for route Suspense and auth gates.
 * Prefer this over Ant Design's default multi-dot spinner for shell-level waits.
 */
export function BrandLoading({
  tip,
  variant = 'page',
  showLogo = true,
  label = interfaceCopy('加载中'),
  className,
  ...rest
}: BrandLoadingProps) {
  useInterfaceLanguage();
  const { profile } = useBranding();
  const logoLight = resolveBrandingAsset(profile, 'logo');
  const logoDark = resolveBrandingAsset(profile, 'logo_dark');
  const statusLabel = tip?.trim() || label;

  return (
    <div
      className={[
        'brand-loading',
        `brand-loading-${variant}`,
        showLogo ? '' : 'brand-loading-bar-only',
        className
      ]
        .filter(Boolean)
        .join(' ')}
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={statusLabel}
      {...rest}
    >
      <div className="brand-loading-stage">
        <div className="brand-loading-mark">
          {showLogo ? (
            <div className="brand-loading-logo-orbit" aria-hidden="true">
              <div className="brand-loading-logo-pulse">
                <img
                  className="brand-loading-logo brand-loading-logo-light"
                  src={logoLight}
                  alt=""
                />
                <img className="brand-loading-logo brand-loading-logo-dark" src={logoDark} alt="" />
              </div>
            </div>
          ) : null}
          <span className="brand-loading-bar" aria-hidden="true" />
        </div>
        <span className="brand-loading-sr-only">{statusLabel}</span>
        {tip ? (
          <span key={statusLabel} className="brand-loading-tip">
            {tip}
          </span>
        ) : null}
      </div>
    </div>
  );
}
