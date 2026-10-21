import { Context } from '@keeco/cordis';
import { MeetingUIRegistry, createMeetingUIPlugin } from './registry';

export async function createBundledMeetingUI() {
  const root = new Context();
  const registry = new MeetingUIRegistry(root);
  const plugin = root.plugin(
    createMeetingUIPlugin({
      pluginKey: 'keeco.meeting',
      version: '0.1.0',
      contractVersion: 1,
      load: () => import('./surfaces')
    })
  );
  try {
    await plugin;
    registry.resolve();
  } catch (error) {
    await plugin.dispose();
    throw error;
  }
  return { registry, dispose: () => plugin.dispose() };
}
let runtime: ReturnType<typeof createBundledMeetingUI> | undefined;
export function getMeetingUIRuntime() {
  return (runtime ??= createBundledMeetingUI().catch((error) => {
    runtime = undefined;
    throw error;
  }));
}
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void runtime?.then((instance) => instance.dispose()).catch(() => {});
  });
