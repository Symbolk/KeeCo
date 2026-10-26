import { ApplicationSurface } from '../plugins/runtime';
export default function AutomationPage() {
  return <ApplicationSurface slot="resource.page" id="automation.directory" />;
}
export {
  automationConversationPath,
  automationTemplates as templates
} from '../../../../packages/plugins/src/builtin/automation/client/automationTemplates';
export { formatFrequency } from '../../../../packages/plugins/src/builtin/automation/client/automationTaskModel';
