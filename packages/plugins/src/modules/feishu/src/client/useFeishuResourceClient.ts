import { useContext, useMemo } from 'react';
import { PluginResourceContext } from '@keeco/shared/api/pluginResourceContext';
import { createFeishuResourceClient, feishuResourcesApi } from './resourceApi';

export function useFeishuResourceClient() {
  const root = useContext(PluginResourceContext)?.root;
  return useMemo(() => (root ? createFeishuResourceClient(root) : feishuResourcesApi), [root]);
}
