import type { QueryClient } from '@tanstack/react-query';

const channelName = 'keeco-ui-plugins-changed';
const listeners = new WeakMap<QueryClient, BroadcastChannel>();

export async function refreshUIPlugins(client: QueryClient) {
  if (typeof BroadcastChannel === 'function') {
    const active = listeners.get(client);
    const channel = active ?? new BroadcastChannel(channelName);
    channel.postMessage('changed');
    if (!active) channel.close();
  }
  await client.invalidateQueries({ queryKey: ['ui-plugin-state'] });
}

export function listenForUIPluginChanges(client: QueryClient) {
  if (typeof BroadcastChannel !== 'function') return;
  const channel = new BroadcastChannel(channelName);
  listeners.set(client, channel);
  channel.onmessage = (event) => {
    if (event.data === 'changed') void client.invalidateQueries({ queryKey: ['ui-plugin-state'] });
  };
  return () => {
    if (listeners.get(client) === channel) listeners.delete(client);
    channel.close();
  };
}
