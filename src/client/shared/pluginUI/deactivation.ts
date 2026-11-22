export type PluginDeactivationTarget = {
  installationId?: string;
  packageKey?: string;
  bundledPluginKey?: string;
};
type Restore = () => void;
type Participant = {
  target: PluginDeactivationTarget;
  prepare: () => Promise<Restore>;
};
const participants = new Set<Participant>();

/** Plugin-owned resources drain while their server capabilities still exist. */
export function registerPluginDeactivation(
  target: PluginDeactivationTarget,
  prepare: Participant['prepare']
) {
  const participant = { target, prepare };
  participants.add(participant);
  return () => {
    participants.delete(participant);
  };
}

/** Applies to this client only; remote revocations still use the normal disposal path. */
export async function withPluginDeactivation<T>(
  target: PluginDeactivationTarget,
  change: () => Promise<T>
): Promise<T> {
  const selected = [...participants].filter(({ target: owner }) =>
    (['installationId', 'packageKey', 'bundledPluginKey'] as const).some(
      (key) => target[key] !== undefined && target[key] === owner[key]
    )
  );
  const results = await Promise.allSettled(selected.map((entry) => entry.prepare()));
  try {
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    return await change();
  } catch (error) {
    for (const result of results) if (result.status === 'fulfilled') result.value();
    throw error;
  }
}
