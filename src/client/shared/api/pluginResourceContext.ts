import { createContext, useContext } from 'react';
import { pluginResourcesApi } from './pluginResources';
export const PluginResourceContext = createContext<typeof pluginResourcesApi | null>(null);
export function usePluginResourceClient() {
  return useContext(PluginResourceContext) ?? pluginResourcesApi;
}
