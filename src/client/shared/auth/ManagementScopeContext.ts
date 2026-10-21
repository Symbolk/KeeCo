import { createContext } from 'react';

/** Set only after the management credential has been verified. */
export const ManagementScopeContext = createContext<{ tenantId: string } | null>(null);
