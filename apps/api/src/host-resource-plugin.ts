import type { Plugin } from '@keeco/cordis';

interface ResourceExposure {
  readonly service: object;
  probe(): Promise<void>;
}
declare module '@keeco/cordis' {
  interface Context {
    sessionsPluginHost: ResourceExposure;
    projectsPluginHost: ResourceExposure;
    filesPluginHost: ResourceExposure;
    notificationsPluginHost: ResourceExposure;
    calendarPluginHost: ResourceExposure;
  }
}

/** The host owns shared storage and sessions. The Loader owns this feature exposure. */
export function createHostResourcePlugin(options: {
  name:
    | 'keeco-sessions'
    | 'keeco-projects'
    | 'keeco-personal-files'
    | 'keeco-notifications'
    | 'keeco-system-calendar';
  provide:
    | 'sessionsPluginHost'
    | 'projectsPluginHost'
    | 'filesPluginHost'
    | 'notificationsPluginHost'
    | 'calendarPluginHost';
  service: object;
  probe?(): Promise<void>;
}): Plugin.Object {
  return {
    name: options.name,
    provide: [options.provide],
    async apply(ctx) {
      await options.probe?.();
      let active = true;
      ctx.effect(() => () => {
        active = false;
      });
      ctx.provide(options.provide, {
        service: options.service,
        async probe() {
          if (!active) throw new Error('plugin_resource_unavailable');
          await options.probe?.();
          if (!active) throw new Error('plugin_resource_unavailable');
        }
      });
    }
  };
}
