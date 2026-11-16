// Only a live Cordis effect may expose a strategy. Finishing a cold archive
// selects the verified implementation for that effect (or its next mount).
export function retainedAuthoringMounts<T extends { pin: { plugin: string } }>(registry: {
  register(value: T): () => void;
}) {
  const retained = new Map<string, T>();
  const mounted = new Map<string, { release: () => void }>();
  return {
    mount(source: T) {
      const key = source.pin.plugin;
      if (mounted.has(key)) throw new Error('authoring_plugin_already_mounted');
      const slot = { release: registry.register(retained.get(key) ?? source) };
      mounted.set(key, slot);
      return () => {
        if (mounted.get(key) !== slot) return;
        mounted.delete(key);
        slot.release();
      };
    },
    retain(verified: T) {
      const key = verified.pin.plugin;
      if (retained.get(key) === verified) return;
      const slot = mounted.get(key);
      if (slot) {
        const release = registry.register(verified);
        slot.release();
        slot.release = release;
      }
      retained.set(key, verified);
    }
  };
}
