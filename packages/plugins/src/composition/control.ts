import type { Fiber, Plugin } from '@keeco/cordis';
import type { PluginRegistration } from './mount.js';
const activity = new WeakMap<object, () => boolean>();
export function controlledPluginIsActive(plugin: Plugin | undefined): boolean | undefined {
  return plugin && activity.get(plugin)?.();
}

export interface RuntimePluginManagementEntry {
  key: string;
  name: string;
  version: string;
  consequence: string;
  href: string;
}

export interface RuntimePluginState {
  key: string;
  revision: number;
  enabled: boolean;
  phase: 'idle' | 'changing' | 'failed';
  commandKey: string | null;
}
export interface RuntimePluginControlStore {
  read(key: string): Promise<RuntimePluginState>;
  claim(
    key: string,
    expected: number,
    enabled: boolean,
    commandKey: string,
    accountId: string
  ): Promise<RuntimePluginState>;
  settle(key: string, revision: number, phase: 'idle' | 'failed'): Promise<void>;
}
export class RuntimePluginControlError extends Error {
  constructor(readonly code: 'conflict' | 'unavailable' | 'denied') {
    super(code);
  }
}

/** Management adapter for explicitly supplied Cordis entries. Cordis owns all resources;
 * this adapter stores intent and never discovers modules or supplies resource permissions. */
export class RuntimePluginControls {
  private readonly entries = new Map<
    string,
    {
      current: () => Fiber | undefined;
      apply(enabled: boolean): Promise<void>;
    }
  >();
  private tail: Promise<unknown> = Promise.resolve();
  private readonly applying = new Set<string>();
  constructor(private readonly store: RuntimePluginControlStore) {}

  registration(key: string, registration: PluginRegistration): PluginRegistration {
    if (typeof registration.plugin !== 'object')
      throw new Error('Controlled entry must declare an object plugin');
    return { ...registration, plugin: this.wrap(key, registration.plugin) };
  }

  wrap<C>(key: string, plugin: Plugin.Object<C>): Plugin.Object<C> {
    const wrapper: Plugin.Object<C> = {
      ...plugin,
      name: `${plugin.name}-control`,
      apply: async (ctx, config) => {
        if (this.entries.has(key)) throw new Error('Duplicate runtime plugin control');
        let fiber: Fiber | undefined;
        const entry = {
          current: () => fiber,
          async apply(enabled: boolean) {
            if (enabled && fiber?.state === 2) return;
            if (fiber) {
              await fiber.dispose();
              fiber = undefined;
            }
            if (enabled) {
              fiber = ctx.plugin(plugin, config);
              await fiber;
              if (fiber.state !== 2) throw new RuntimePluginControlError('unavailable');
            }
          }
        };
        this.entries.set(key, entry);
        ctx.effect(() => async () => {
          this.entries.delete(key);
          await this.tail.catch(() => {});
          await fiber?.dispose();
        });
        const state = await this.store.read(key);
        try {
          await entry.apply(state.enabled);
          if (state.phase !== 'idle') await this.store.settle(key, state.revision, 'idle');
        } catch {
          await this.store.settle(key, state.revision, 'failed');
        }
      }
    };
    activity.set(wrapper, () => this.entries.get(key)?.current()?.state === 2);
    return wrapper;
  }

  async view(key: string) {
    const state = await this.store.read(key);
    const owner = this.entries.get(key);
    const active = owner?.current()?.state === 2;
    return {
      ...state,
      active,
      available: !!owner,
      status:
        state.phase === 'failed'
          ? 'failed'
          : state.phase === 'changing'
            ? this.applying.has(key)
              ? 'changing'
              : 'failed'
            : active
              ? 'enabled'
              : state.enabled
                ? 'unavailable'
                : 'disabled'
    };
  }

  change(
    key: string,
    expected: number,
    enabled: boolean,
    commandKey: string,
    accountId: string,
    authorize: () => Promise<boolean> = async () => true
  ) {
    const job = this.tail
      .catch(() => {})
      .then(async () => {
        if (!(await authorize())) throw new RuntimePluginControlError('denied');
        const owner = this.entries.get(key);
        if (!owner) throw new RuntimePluginControlError('unavailable');
        const current = await this.store.read(key);
        if (current.commandKey === commandKey) {
          if (current.enabled !== enabled || current.revision !== expected + 1)
            throw new RuntimePluginControlError('conflict');
          return this.view(key);
        }
        this.applying.add(key);
        try {
          const claimed = await this.store.claim(key, expected, enabled, commandKey, accountId);
          try {
            await owner.apply(enabled);
            await this.store.settle(key, claimed.revision, 'idle');
          } catch {
            await this.store.settle(key, claimed.revision, 'failed');
          }
        } finally {
          this.applying.delete(key);
        }
        return this.view(key);
      });
    this.tail = job;
    return job;
  }
}
