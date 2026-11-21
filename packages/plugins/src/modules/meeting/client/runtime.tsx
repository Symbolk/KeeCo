import { createContext, useContext, useSyncExternalStore } from 'react';
import { UIAvailabilityContext } from '@keeco/shared/pluginUI/index';
import { MeetingUIRegistry, createMeetingUIPlugin } from './registry';

export const MeetingUIContext = createContext<MeetingUIRegistry | null>(null);
const empty = () => undefined;
const noSubscribe = () => () => {};

/** No implicit root: the application mounts this projection from authenticated host facts. */
export function useMeetingUIBinding() {
  const registry = useContext(MeetingUIContext);
  const availability = useContext(UIAvailabilityContext);
  const binding = useSyncExternalStore(
    registry?.subscribe ?? noSubscribe,
    registry?.snapshot ?? empty
  );
  return availability && !availability.ready ? undefined : binding;
}

export function bundledMeetingUIPlugin() {
  return createMeetingUIPlugin({
    pluginKey: 'keeco.meeting',
    version: '0.1.0',
    contractVersion: 1,
    load: () => import('./surfaces')
  });
}
