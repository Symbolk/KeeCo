import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, ConfirmActionButton } from '@keeco/components/basic';
import { apiCommand } from '../api/client';
import { useAuth } from '../auth';
import { queryKeys } from '../hooks/queryKeys';
import { interfaceCopy } from '../interfaceCopy';
import type { PluginDisplayDocument } from './display';
import { isLingjiPlugin } from './pluginCapabilities';

/** Consume the server-owned action and revision; installation never follows from browsing. */
export function PluginLifecycleActions({ document }: { document: PluginDisplayDocument }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const running = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const command = document.lifecycle;
  if (!isLingjiPlugin(document) || !command || command.packageKey !== document.product.packageKey)
    return null;

  async function apply() {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError('');
    try {
      await apiCommand('/api/v1/session-plugins/lifecycle', command);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : interfaceCopy('操作未完成，请重试。'));
      throw cause;
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.pluginMarket.catalog(user?.tenantId ?? '')
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.sessionPluginCatalog.current })
      ]);
      running.current = false;
      setPending(false);
    }
  }
  return (
    <div>
      {command.action === 'disable' ? (
        <ConfirmActionButton
          loading={pending}
          onConfirm={apply}
          confirmContent={interfaceCopy(
            '停用后，DataMind 将无法继续查询或接入资料，已接入的数据会保留。'
          )}
        >
          {interfaceCopy('停用')}
        </ConfirmActionButton>
      ) : (
        <Button
          type="primary"
          loading={pending}
          disabled={pending}
          onClick={() => void apply().catch(() => undefined)}
        >
          {interfaceCopy(command.action === 'install' ? '安装' : '启用')}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
