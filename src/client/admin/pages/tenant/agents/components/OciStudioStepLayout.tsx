import type { ReactNode } from 'react';

export function OciStudioStepLayout({
  children,
  className,
  footer
}: {
  children: ReactNode;
  className?: string;
  footer?: ReactNode;
}) {
  return (
    <div className={['agent-import-studio-step', className].filter(Boolean).join(' ')}>
      <div className="agent-import-studio-step-body">{children}</div>
      {footer}
    </div>
  );
}
