import type { CSSProperties, HTMLAttributes } from 'react';
import './NameAvatar.css';

const DEFAULT_FALLBACK_TEXT = '员';

export interface NameAvatarProps extends Omit<
  HTMLAttributes<HTMLSpanElement>,
  'children' | 'color'
> {
  fullText?: string | null;
  fallbackText?: string;
  color?: string;
  backgroundColor?: string;
  size?: number | string;
}

export function NameAvatar({
  fullText,
  fallbackText = DEFAULT_FALLBACK_TEXT,
  color,
  backgroundColor,
  size,
  className,
  style,
  title,
  'aria-hidden': ariaHidden,
  'aria-label': ariaLabel,
  ...spanProps
}: NameAvatarProps) {
  const normalizedText = fullText?.trim() ?? '';
  const text = formatNameAvatarText(normalizedText, fallbackText);
  const avatarStyle = {
    ...style,
    ...(color ? { '--name-avatar-color': color } : {}),
    ...(backgroundColor ? { '--name-avatar-background': backgroundColor } : {}),
    ...(size !== undefined ? { '--name-avatar-size': cssLength(size) } : {})
  } as CSSProperties;

  return (
    <span
      {...spanProps}
      aria-hidden={ariaHidden}
      aria-label={ariaHidden ? undefined : (ariaLabel ?? `${normalizedText || '用户'}头像`)}
      className={['name-avatar', className].filter(Boolean).join(' ')}
      style={avatarStyle}
      title={title ?? (normalizedText || undefined)}
    >
      {text}
    </span>
  );
}

export function formatNameAvatarText(
  value?: string | null,
  fallbackText = DEFAULT_FALLBACK_TEXT
): string {
  const fallback = fallbackText.trim() || DEFAULT_FALLBACK_TEXT;
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return fallback;

  const chineseChars = Array.from(trimmed.match(/[\u4e00-\u9fff]/g)?.join('') ?? '');
  if (chineseChars.length > 0) {
    return chineseChars.slice(chineseChars.length > 2 ? -2 : -1).join('');
  }

  const compactText = Array.from(trimmed.replace(/\s+/g, ''));
  return compactText.slice(0, 2).join('').toUpperCase() || fallback;
}

function cssLength(value: number | string): string {
  return typeof value === 'number' ? `${value}px` : value;
}
