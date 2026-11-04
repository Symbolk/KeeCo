import { createContext } from 'react';

/** Set only after the management credential has been verified. */
export const ManagementScopeContext = createContext<{
  tenantId: string;
  hasPlatform?: boolean;
  hasEnterprise?: boolean;
} | null>(null);

export const ManagementToolbarContext = createContext<{
  name: string;
  busy: boolean;
  error: string;
  leave: () => Promise<void>;
} | null>(null);
