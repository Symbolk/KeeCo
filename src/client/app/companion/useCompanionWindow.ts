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
        return true;
      } catch {
        setError('浮窗操作未完成，请重试');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [bridge]
  );
  const showMenu = useCallback(async () => {
    try {
      if (!bridge?.showCompanionMenu) throw new Error('menu_unavailable');
      const action = await bridge.showCompanionMenu();
      setError('');
      return action;
    } catch {
      setError('菜单未能打开，请重试');
      return null;
    }
  }, [bridge]);
  return { available: !!bridge?.controlCompanion, state, error, busy, command, reload, showMenu };
}
