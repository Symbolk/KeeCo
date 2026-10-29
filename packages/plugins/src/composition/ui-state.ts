import type { Composition } from './mount.js';

/** Read-only projection; neither UI bindings nor their generations grant execution rights. */
export function createUIPluginStateReader(incarnation: string, snapshot: Composition['snapshot']) {
  return () => ({
    bindings: snapshot().flatMap(({ runtime }) =>
      runtime?.ui
        ? [
            {
              pluginKey: runtime.key,
              version: runtime.version,
              active: runtime.ui.active,
              generation:
                runtime.ui.active && runtime.ui.generation !== null
                  ? `${incarnation}:${runtime.ui.generation}`
                  : null
            }
          ]
        : []
    )
  });
}
