import {
  browserGrantCache,
  browserGrantKey,
  browserProofProtocol,
  localBrowserOrigin
} from '@keeco/contracts/local-browser-access';

let originProof = '';

export async function loadLocalBrowserGrant() {
  if (!['https:', 'http:'].includes(window.location.protocol)) return;
  const origin = window.location.origin;
  if (localBrowserOrigin(origin) !== origin || !('caches' in window)) return;
  const read = async () => {
    const cache = await caches.open(browserGrantCache);
    originProof = (await (await cache.match(browserGrantKey))?.text()) ?? '';
  };
  await read().catch(() => {
    originProof = '';
  });
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(browserGrantCache);
    channel.onmessage = () => {
      void read().catch(() => {
        originProof = '';
      });
    };
  }
}

/** The browser does not run service-worker fetch handlers for WebSocket upgrades. */
export function localBrowserSocketProtocols(url: string, protocol: string): string | string[] {
  if (!originProof) return protocol;
  const target = new URL(url, window.location.href);
  const sameListener =
    target.host === window.location.host &&
    target.protocol === (window.location.protocol === 'https:' ? 'wss:' : 'ws:');
  return sameListener && target.pathname.startsWith('/api/')
    ? [protocol, browserProofProtocol + originProof]
    : protocol;
}
