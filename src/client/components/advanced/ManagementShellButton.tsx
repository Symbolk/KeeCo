import { forwardRef } from 'react';
import { Button, type ButtonProps } from '../basic';
import './ManagementShellButton.css';

/** Navigation controls share typography, focus treatment and touch targets. */
export const ManagementShellButton = forwardRef<HTMLButtonElement | HTMLAnchorElement, ButtonProps>(
  function ManagementShellButton(props, ref) {
    return <Button {...props} ref={ref} />;
  }
);

/** A date preset filters the current dashboard; it does not navigate to a tab. */
export function ManagementRangePreset({
  active,
  ...props
}: Omit<ButtonProps, 'color' | 'variant' | 'className'> & { active: boolean }) {
  return (
    <Button
      {...props}
      className="keeco-management-range-preset"
      aria-pressed={active}
      color={active ? 'default' : 'primary'}
      variant={active ? 'outlined' : 'text'}
    />
  );
}
