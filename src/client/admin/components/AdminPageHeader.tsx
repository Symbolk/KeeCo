import type { ReactNode } from 'react';

interface AdminPageHeaderProps {
  kicker?: string;
  title: string;
  description?: string;
  extra?: ReactNode;
  className?: string;
}

export function AdminPageHeader({ extra, className }: AdminPageHeaderProps) {
  if (!extra) return null;

  return (
    <section className={['admin-page-actions', className].filter(Boolean).join(' ')}>
      {extra}
    </section>
  );
}
