import { createProducerPlugin } from '../producer-plugin.js';

export function createKleinPlugin(
  capabilities: readonly string[],
  instructions: string,
  activate: () => () => Promise<void>
): ReturnType<typeof createProducerPlugin> {
  return createProducerPlugin('klein', capabilities, instructions, activate, undefined, [
    'klein.inspect',
    'klein.draft'
  ]);
}
