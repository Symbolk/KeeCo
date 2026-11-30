import { forwardRef } from 'react';
import { Button, type ButtonProps } from '../basic';
import './TimelineNavigationButton.css';

/** Timeline markers and stacked excerpts are navigation, not text action rows. */
export const TimelineNavigationButton = forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps & { kind?: 'marker' | 'history' | 'excerpt' }
>(function TimelineNavigationButton({ kind = 'marker', className, ...props }, ref) {
  return (
    <Button
      type="text"
      {...props}
      ref={ref}
      className={['keeco-timeline-navigation', `keeco-timeline-navigation--${kind}`, className]
        .filter(Boolean)
        .join(' ')}
    />
  );
});
