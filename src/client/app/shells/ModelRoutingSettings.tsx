import { ApplicationSurface } from '../plugins/runtime';
export function ModelRoutingSettings(props: { subjectId?: string }) {
  return (
    <ApplicationSurface
      slot="settings.task-defaults"
      id="model-routing.settings"
      settings={props}
    />
  );
}
