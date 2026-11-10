import { ApplicationSurface } from '../plugins/runtime';
export function ModelRoutingSettings(props: {
  subjectId?: string;
  models: {
    value: string;
    label: string;
    disabled?: boolean;
    modelOrigin?: import('@keeco/contracts').ModelOrigin;
    enterpriseProvided?: boolean;
  }[];
}) {
  return (
    <ApplicationSurface
      slot="settings.task-defaults"
      id="model-routing.settings"
      settings={props}
    />
  );
}
