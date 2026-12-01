// Compatibility with existing desktop bootstrap IPC clients.
export type LocalHostProofPurpose = 'desktop-session';

export const LOCAL_HOST_STARTUP_MESSAGE = 'local-startup';
export type LocalHostStartupStage = 'local-data' | 'builtin-apps';

export function readLocalHostStartupStage(message: unknown): LocalHostStartupStage | null {
  if (
    message === null ||
    typeof message !== 'object' ||
    !('type' in message) ||
    message.type !== LOCAL_HOST_STARTUP_MESSAGE ||
    !('stage' in message)
  ) {
    return null;
  }
  return message.stage === 'local-data' || message.stage === 'builtin-apps' ? message.stage : null;
}
