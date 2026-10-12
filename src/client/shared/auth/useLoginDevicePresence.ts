import { useEffect } from 'react';
import { apiRequest } from '../api/client';

/** One connection per tab; the server aggregates these by the durable device. */
export function useLoginDevicePresence(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn || typeof WebSocket === 'undefined') return;
    let disposed = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;
    const connect = () => {
      if (disposed) return;
      const url = new URL('/api/v1/account/devices/presence', window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(url);
      socket.onopen = () => {
        delay = 1000;
      };
      socket.onclose = () => {
        if (disposed) return;
        // A revoked device must leave the authenticated UI, not reconnect forever.
        void apiRequest('/api/v1/account/devices')
          .then(() => {
            if (!disposed) {
              retry = setTimeout(connect, delay);
              delay = Math.min(delay * 2, 30_000);
            }
          })
          .catch(() => {
            if (!disposed) retry = setTimeout(connect, 30_000);
          });
      };
      socket.onerror = () => socket?.close();
    };
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, [signedIn]);
}
