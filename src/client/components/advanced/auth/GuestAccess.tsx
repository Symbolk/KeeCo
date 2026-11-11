import { ContentState } from '@keeco/components/basic/ContentState';
import '@keeco/components/advanced/auth/guestAccess.css';

export function GuestAccessEmpty({
  description,
  hint,
  variant = 'page'
}: {
  description: string;
  hint?: string;
  variant?: 'page' | 'rail';
}) {
  const compact = variant === 'rail';

  return (
    <div className={`guest-access-empty guest-access-empty-${variant}`}>
      {compact ? (
        <p>{description}</p>
      ) : (
        <ContentState layout="fill" title={description} description={hint} />
      )}
    </div>
  );
}
