import { useAuth } from '@keeco/shared/auth';
import { ContentState } from '@keeco/components/basic/ContentState';
import './guestAccess.css';

export function useSignedIn(): boolean {
  return useAuth().status === 'authenticated';
}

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
