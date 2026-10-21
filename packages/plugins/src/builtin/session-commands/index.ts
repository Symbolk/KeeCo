import { Context } from '@keeco/cordis';
import {
  SessionCommandRegistry,
  createSessionCommandRegistryPlugin,
  type SessionCommandPorts
} from './registry.js';
import { askCommandPlugin, askCommandDefinition } from '../command-ask/index.js';
import { planCommandPlugin, planCommandDefinition } from '../command-plan/index.js';
import { executeCommandPlugin, executeCommandDefinition } from '../command-execute/index.js';
import { goalCommandPlugin, goalCommandDefinition } from '../command-goal/index.js';
import { compactCommandPlugin, compactCommandDefinition } from '../command-compact/index.js';
import {
  permissionCommandPlugin,
  permissionCommandDefinition
} from '../command-permission/index.js';
export * from './registry.js';

const contributions = [
  { plugin: askCommandPlugin, definition: askCommandDefinition },
  { plugin: planCommandPlugin, definition: planCommandDefinition },
  { plugin: executeCommandPlugin, definition: executeCommandDefinition },
  { plugin: goalCommandPlugin, definition: goalCommandDefinition },
  { plugin: compactCommandPlugin, definition: compactCommandDefinition },
  { plugin: permissionCommandPlugin, definition: permissionCommandDefinition }
];
export const sessionCommandPlugins = contributions.map((entry) => entry.plugin);
export const sessionCommandDefinitions = contributions.map((entry) => entry.definition);

/** One host lifecycle; individual command fibers may be unloaded independently. */
export async function createSessionCommands(
  ports: SessionCommandPorts = {},
  selected = sessionCommandPlugins
) {
  const context = new Context();
  const registry = new SessionCommandRegistry();
  await context.plugin(createSessionCommandRegistryPlugin(registry, ports));
  const fibers = new Map<string, ReturnType<Context['plugin']>>();
  for (const plugin of selected) {
    const fiber = context.plugin(plugin);
    await fiber;
    fibers.set(plugin.name!, fiber);
  }
  return { registry, fibers, dispose: () => context.fiber.dispose() };
}
