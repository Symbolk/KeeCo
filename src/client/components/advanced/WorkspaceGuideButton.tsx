import { forwardRef, type ComponentProps, type ReactNode } from 'react';
import { Button } from '../basic/Controls';
import './WorkspaceGuideButton.css';

/** DSH guide capsule, shared with launchers that contribute a split action. */
export const WorkspaceGuideButton = forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ComponentProps<typeof Button>
>(function WorkspaceGuideButton({ className, ...props }, ref) {
  return (
    <Button
      {...props}
      ref={ref}
      className={['workspace-guide-entry', className].filter(Boolean).join(' ')}
    />
  );
});

export function WorkspaceGuideSplit({
  children,
  className
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={['workspace-guide-split', className].filter(Boolean).join(' ')}>{children}</div>
  );
}
