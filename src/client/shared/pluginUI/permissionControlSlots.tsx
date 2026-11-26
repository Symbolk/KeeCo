import type { ComponentType } from 'react';
import type { SlotName, SlotOwner } from '@keeco/client-ui';
import type { Binding, TypedBinding } from './index';
import { SlotCore, type SlotHandle } from './slotCore';

type PermissionSlotName = 'session.approval-card' | 'session.composer.permission-level';

/** Registration callback the owning plugin fulfils with its approval views. */
export type PermissionViewRegistrar = <N extends PermissionSlotName>(
  name: N,
  View: ComponentType<SlotOwner<N>>
) => void;

let registerSlotViews: ((register: PermissionViewRegistrar) => void) | undefined;

/** The app wiring injects the owning plugin's views at startup. Shared
 * infrastructure stays free of plugin business imports; call this before the
 * first permission slot renders (app entry does it as a side-effect import). */
export function setPermissionSlotViews(registerViews: (register: PermissionViewRegistrar) => void) {
  registerSlotViews = registerViews;
}

// These outlets receive live approval callbacks. Keep their registry private to the
// host, including while the account's installable client modules are loading.
function createPermissionSlots() {
  const core = new SlotCore<Binding | TypedBinding>();
  const hostSlots: Partial<Record<SlotName, SlotHandle>> = {};
  const source = Object.freeze({
    bundledPluginKey: 'keeco.permission-control',
    moduleId: '@keeco/plugins/permission-control/client',
    version: '0.1.0',
    generation: 'builtin'
  });
  const signal = new AbortController().signal;
  registerSlotViews?.((name, Component) => {
    const { handle } = core.declare({ name, kind: 'single', scope: 'session-maybe' });
    hostSlots[name] = handle;
    const View = Component as unknown as ComponentType<Record<string, unknown>>;
    core.add({
      token: Symbol(name),
      name,
      id: name,
      order: 0,
      priority: 0,
      legacy: false,
      source,
      value: { id: name, slot: name, generation: 1, source, signal, View, load: async () => View }
    });
  });
  return { core, hostSlots };
}
let slots: ReturnType<typeof createPermissionSlots> | undefined;
export function permissionSlotRegistry() {
  return (slots ??= createPermissionSlots());
}
