import { app, dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { desktopText, type DesktopLanguage } from './localization.js';
import type { LocalFiles } from './local-files.js';
import { HOST_IPC } from './protocol.js';

export function registerLocalFiles(
  guard: (event: IpcMainInvokeEvent) => boolean,
  service: () => LocalFiles | undefined,
  window: () => BrowserWindow | null,
  language: () => DesktopLanguage
) {
  let busy = false;
  let confirmCaller: (() => boolean) | undefined;
  function handle<Args extends unknown[], Result>(
    channel: string,
    action: (files: LocalFiles, ...args: Args) => Promise<Result> | Result
  ) {
    const exclusive =
      channel === HOST_IPC.chooseLocalFolder ||
      channel === HOST_IPC.trustLocalFolder ||
      channel === HOST_IPC.createLocalFolder;
    ipcMain.handle(channel, async (event, ...args: Args) => {
      const files = service();
      if (!guard(event) || !files) throw new Error('host_ipc_denied');
      if (exclusive && busy) throw new Error('local_files_busy');
      if (exclusive) {
        busy = true;
        confirmCaller = () => guard(event) && service() === files;
      }
      try {
        const result = await action(files, ...args);
        if (!guard(event)) {
          if (
            channel === HOST_IPC.chooseLocalFolder &&
            result &&
            typeof result === 'object' &&
            'token' in result &&
            typeof result.token === 'string'
          ) {
            files.close(result.token);
          }
          throw new Error('host_ipc_denied');
        }
        return result;
      } catch (error) {
        if (
          channel === HOST_IPC.createLocalFolder &&
          (error as NodeJS.ErrnoException)?.code === 'EEXIST'
        )
          throw new Error('local_name_exists', { cause: error });
        // OS errors include absolute host paths.
        if (
          error instanceof Error &&
          /^local_(folder_changed|path_link|open_failed|file_too_large|file_changed)$/.test(
            error.message
          )
        )
          throw error;
        throw new Error('local_files_unavailable', { cause: error });
      } finally {
        if (exclusive) {
          busy = false;
          confirmCaller = undefined;
        }
      }
    });
  }
  handle(HOST_IPC.chooseLocalFolder, async (files) => {
    const parent = window();
    if (!parent) return null;
    const result = await dialog.showOpenDialog(parent, {
      title: desktopText('打开本机文件夹', language()),
      properties: ['openDirectory'],
      securityScopedBookmarks: process.mas === true
    });
    const selected = result.filePaths[0];
    if (result.canceled || !selected) return null;
    const bookmark = result.bookmarks?.[0];
    if (process.mas && !bookmark) throw new Error('local_files_unavailable');
    const stop = bookmark ? app.startAccessingSecurityScopedResource(bookmark) : undefined;
    return files.select(selected, stop ? () => stop() : undefined);
  });
  handle(HOST_IPC.listLocalFolder, (files, token: string, parts: string[]) =>
    files.list(token, parts)
  );
  handle(
    HOST_IPC.listLocalFolderPage,
    (files, token: string, parts: string[], cursor?: Parameters<LocalFiles['listPage']>[2]) =>
      files.listPage(token, parts, cursor)
  );
  handle(HOST_IPC.trustLocalFolder, (files, token: string, trusted: boolean) => {
    if (typeof trusted !== 'boolean') throw new Error('invalid_trust');
    return files.setTrust(token, trusted);
  });
  handle(HOST_IPC.openLocalFile, (files, token: string, parts: string[]) =>
    files.open(token, parts)
  );
  handle(HOST_IPC.revealLocalFolder, (files, token: string, parts: string[]) =>
    files.revealFolder(token, parts)
  );
  handle(HOST_IPC.createLocalFolder, (files, token: string, parts: string[], name: string) =>
    files.createFolder(token, parts, name, async (path) => {
      const parent = window();
      if (!parent) return false;
      const result = await dialog.showMessageBox(parent, {
        type: 'question',
        message: desktopText('在此位置新建文件夹？', language()),
        detail: path,
        buttons: [desktopText('取消', language()), desktopText('新建文件夹', language())],
        defaultId: 1,
        cancelId: 0
      });
      return result.response === 1 && window() === parent && confirmCaller?.() === true;
    })
  );
  handle(HOST_IPC.readLocalFile, (files, token: string, parts: string[]) =>
    files.read(token, parts)
  );
  // Releasing a handle must also work during an outstanding list or dialog.
  ipcMain.handle(HOST_IPC.closeLocalFolder, (event, token: unknown) => {
    if (!guard(event) || typeof token !== 'string') throw new Error('host_ipc_denied');
    service()?.close(token);
  });
}
