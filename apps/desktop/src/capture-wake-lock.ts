import type { IpcMain, IpcMainInvokeEvent, PowerSaveBlocker, WebContents } from 'electron';
import { HOST_IPC } from './protocol.js';

/** Only the trusted recording window can hold suspension locks. Renderer death releases them. */
export function installCaptureWakeLocks(
  ipc: Pick<IpcMain, 'handle'>,
  power: Pick<PowerSaveBlocker, 'start' | 'stop'>,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  activityChanged?: () => void
): () => void {
  const owners = new Map<WebContents, { ids: Set<number>; clear: () => void }>();
  const clearAll = () => {
    for (const owner of [...owners.values()]) owner.clear();
  };
  ipc.handle(HOST_IPC.acquireCaptureWakeLock, (event) => {
    if (!trusted(event)) throw new Error('untrusted_capture_sender');
    const contents = event.sender;
    let owner = owners.get(contents);
    if (!owner) {
      const ids = new Set<number>();
      const clear = () => {
        for (const id of ids) power.stop(id);
        ids.clear();
        if (!contents.isDestroyed()) contents.setBackgroundThrottling(true);
        owners.delete(contents);
        activityChanged?.();
        contents.removeListener('destroyed', clear);
        contents.removeListener('render-process-gone', clear);
        contents.removeListener('did-start-navigation', navigate);
      };
      const navigate = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => {
        if (mainFrame && !inPlace) clear();
      };
      owner = { ids, clear };
      owners.set(contents, owner);
      contents.once('destroyed', clear);
      contents.once('render-process-gone', clear);
      contents.on('did-start-navigation', navigate);
    }
    if (owner.ids.size >= 8) throw new Error('capture_wake_lock_limit');
    try {
      if (!owner.ids.size) contents.setBackgroundThrottling(false);
      const id = power.start('prevent-app-suspension');
      owner.ids.add(id);
      if (owner.ids.size === 1) activityChanged?.();
      return id;
    } catch (error) {
      if (!owner.ids.size) owner.clear();
      throw error;
    }
  });
  ipc.handle(HOST_IPC.releaseCaptureWakeLock, (event, id: unknown) => {
    if (!trusted(event)) throw new Error('untrusted_capture_sender');
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0)
      throw new Error('invalid_capture_lock');
    const owner = owners.get(event.sender);
    if (!owner?.ids.has(id)) return;
    power.stop(id);
    owner.ids.delete(id);
    if (!owner.ids.size) owner.clear();
  });
  return clearAll;
}
