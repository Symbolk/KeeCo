export type LocalHostProofPurpose = 'desktop-session' | 'authorize-browser' | 'revoke-browser';

/** Browser cookies have no port scope. Give this listener its own loopback hostname. */
export function localBrowserOrigin(hostOrigin: string): string {
  const url = new URL(hostOrigin);
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  url.hostname = 'keeco-' + port + '.localhost';
  return url.origin;
}
export const localBrowserAccessPage = '/local-browser-access';
export const browserGrantCache = 'keeco-local-browser-grant-v1';
export const browserGrantKey = '/.keeco/browser-origin-proof';
export const browserProofHeader = 'x-keeco-browser-proof';
export const browserProofProtocol = 'keeco-browser-proof.';
export const browserExchange = '/api/v1/auth/browser/exchange';
export const browserAuthorize = '/api/v1/auth/browser/authorize';
export const browserRevoke = '/api/v1/auth/browser/revoke';
