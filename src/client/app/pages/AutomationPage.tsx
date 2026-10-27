import { ApplicationSurface } from '../plugins/runtime';
export default function AutomationPage() {
  return <ApplicationSurface slot="resource.page" id="automation.directory" />;
}
export {
  automationConversationPath,
  automationTemplates as templates
} from '../../../../packages/automation/src/client/automationTemplates';
export { formatFrequency } from '../../../../packages/automation/src/client/automationTaskModel';
