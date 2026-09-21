import { Empty } from 'antd';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@tlaic/shared/auth';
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
  const { t } = useTranslation();
  const compact = variant === 'rail';
  const resolvedHint = hint ?? t('auth.unsignedEmptyHint');

  return (
    <Empty
      className={`guest-access-empty guest-access-empty-${variant}`}
      description={
        compact ? (
          description
        ) : (
          <span className="guest-access-empty-copy">
            <span className="guest-access-empty-title">{description}</span>
            <span className="guest-access-empty-hint">{resolvedHint}</span>
          </span>
        )
      }
    />
  );
}
