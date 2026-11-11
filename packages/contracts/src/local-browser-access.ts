export type LocalHostProofPurpose = 'desktop-session' | 'authorize-browser' | 'revoke-browser';

export const localBrowserAccessPage = '/local-browser-access';
export const browserGrantCache = 'keeco-local-browser-grant-v1';
export const browserGrantKey = '/.keeco/browser-origin-proof';
export const browserProofHeader = 'x-keeco-browser-proof';
export const browserProofProtocol = 'keeco-browser-proof.';
export const browserExchange = '/api/v1/auth/browser/exchange';
export const browserAuthorize = '/api/v1/auth/browser/authorize';
export const browserRevoke = '/api/v1/auth/browser/revoke';
