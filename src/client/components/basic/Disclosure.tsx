import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import './Disclosure.css';

/** Native disclosure semantics with library-owned focus, theme and touch targets. */
const DisclosureRoot = forwardRef<HTMLDetailsElement, ComponentPropsWithoutRef<'details'>>(
  function Disclosure({ className, ...props }, ref) {
    return (
      <details
        {...props}
        ref={ref}
        className={['keeco-disclosure', className].filter(Boolean).join(' ')}
      />
    );
  }
);
const Summary = forwardRef<HTMLElement, ComponentPropsWithoutRef<'summary'>>(function Summary(
  { className, ...props },
  ref
) {
  return (
    <summary
      {...props}
      ref={ref}
      className={['keeco-disclosure-summary', className].filter(Boolean).join(' ')}
    />
  );
});
export const Disclosure = Object.assign(DisclosureRoot, { Summary });
