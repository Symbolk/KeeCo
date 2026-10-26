import { useCallback, useEffect, useState } from 'react';
import type { DesktopCompanionCommand, DesktopCompanionState } from '@keeco/contracts';
import { readHostBridge } from '../../shared/host/hostBridge';

export function useCompanionWindow() {
  const [bridge] = useState(readHostBridge);
  const [state, setState] = useState<DesktopCompanionState>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => {
    if (!bridge?.getCompanion) return;
    try {
      setState(await bridge.getCompanion());
      setError('');
    } catch {
      setError('浮窗设置读取失败');
    }
  }, [bridge]);
  useEffect(() => {
    void reload();
    return bridge?.onCompanion?.(setState);
  }, [bridge, reload]);
  const command = useCallback(
    async (value: DesktopCompanionCommand) => {
      if (!bridge?.controlCompanion) return;
      setBusy(true);
      try {
        setState(await bridge.controlCompanion(value));
        setError('');
      } catch {
        setError('浮窗操作未完成，请重试');
      } finally {
        setBusy(false);
      }
    },
    [bridge]
  );
  return { available: !!bridge?.controlCompanion, state, error, busy, command, reload };
}
