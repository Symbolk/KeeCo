import type { CSSProperties } from 'react';
import { type BrandLogoRecord, brandFallbackInitial } from '@keeco/shared/brandLogos';

interface BrandLogoAvatarProps {
  logo?: BrandLogoRecord | null;
  label?: string;
  className?: string;
  imgClassName?: string;
  fallbackClassName?: string;
  title?: string;
}

export function BrandLogoAvatar({
  logo,
  label,
  className = '',
  imgClassName = '',
  fallbackClassName = '',
  title
}: BrandLogoAvatarProps) {
  const displayLabel = label || logo?.name || '';
  const style = logo?.tone
    ? ({ '--brand-logo-color': logo.tone } as CSSProperties & Record<string, string>)
    : undefined;

  return (
    <span
      className={className}
      data-brand={logo?.key}
      style={style}
      title={title ?? logo?.name ?? displayLabel}
      aria-hidden="true"
    >
      {logo ? (
        <img className={imgClassName} src={logo.src} alt="" loading="lazy" />
      ) : (
        <span className={fallbackClassName}>{brandFallbackInitial(displayLabel)}</span>
      )}
    </span>
  );
}
