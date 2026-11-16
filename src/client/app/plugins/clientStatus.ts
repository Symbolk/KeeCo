import { createContext } from 'react';

/** Browser failures are scoped to the affected installation, independently of Host health. */
export const ClientPluginFailuresContext = createContext<ReadonlyMap<string, string>>(new Map());
