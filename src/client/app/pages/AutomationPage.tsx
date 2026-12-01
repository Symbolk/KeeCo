import { ApplicationSurface } from '../plugins/runtime';
export default function AutomationPage() {
  return (
    <ApplicationSurface slot="resource.page" id="automation.directory" loadingScope="module" />
  );
}
