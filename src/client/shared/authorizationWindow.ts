import { readHostBridge } from './host/hostBridge';

export { reserveAuthorizationWindow } from '@keeco/plugins/connections/authorization-window';

export function returnToDesktopAfterAuthorization() {
  void readHostBridge()
    ?.focusWindow?.()
    .catch(() => undefined);
}
