/** Read-only bindings to the exact service objects assembled by a trusted host.
 * A binding enables a bundled renderer; it does not grant execution rights. */
export interface UIPluginBinding {
  pluginKey: string;
  version: string;
  current(): object | null | undefined;
}
export function createUIPluginStateReader(incarnation: string, bindings: readonly UIPluginBinding[]) {
  const generations = new WeakMap<object, number>();
  let sequence = 0;
  return () => ({
    bindings: bindings.map(binding => {
      const service = binding.current();
      if (service && !generations.has(service)) generations.set(service, ++sequence);
      return {
        pluginKey: binding.pluginKey,
        version: binding.version,
        active: !!service,
        generation: service ? `${incarnation}:${generations.get(service)}` : null
      };
    })
  });
}
