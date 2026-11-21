import type { ReactNode } from 'react';

/** The account an authorization just linked. Each plugin fills this with its own account. */
export function PluginAccountSlot({ children }: { children: ReactNode }) {
  return <div className="plugin-account-slot">{children}</div>;
}
