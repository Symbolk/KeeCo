/**
 * Which console issued the request. Platform, tenant-admin, and app
 * surfaces share one API origin and one session cookie. The header remains a
 * request label for logs and documentation routing.
 */

export type ClientApp = 'platform' | 'admin' | 'app';

export const CLIENT_APP_HEADER = 'X-TLAIC-Client-App';

let activeClientApp: ClientApp = 'admin';

/** Configure the fixed surface identity once at app bootstrap. */
export function setClientApp(app: ClientApp): void {
  activeClientApp = app;
}

export function getClientApp(): ClientApp {
  return activeClientApp;
}
