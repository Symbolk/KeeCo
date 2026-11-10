import { UsersRound } from 'lucide-react';
import { useMemo, type CSSProperties } from 'react';
import { collaborationAvatarTone } from './collaborationAvatarTone';
import './collaborationAvatar.css';

export function CollaborationAvatar({
  seed,
  size = 36,
  className
}: {
  seed?: string | null;
  size?: number;
  className?: string;
}) {
  const tone = useMemo(() => collaborationAvatarTone(seed), [seed]);
  const iconSize = size <= 24 ? 12 : 20;

  return (
    <span
      className={['collaboration-avatar', className].filter(Boolean).join(' ')}
      aria-hidden
      style={
        {
          '--collaboration-avatar-color': tone.color,
          '--collaboration-avatar-background': tone.background,
          '--collaboration-avatar-size': `${size}px`,
          '--collaboration-avatar-icon-size': `${iconSize}px`
        } as CSSProperties
      }
    >
      <UsersRound size={iconSize} />
    </span>
  );
}
