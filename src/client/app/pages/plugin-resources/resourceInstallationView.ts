import type {
  ResourceInstallationProvider,
  ResourceInstallationView
} from '@keeco/shared/pluginUI/resourceInstallation';
import { feishuResourceInstallation } from '@keeco/plugins/feishu/client/resourceInstallation';

// Installation, configuration and removal are available before or after activation.
const providers: ResourceInstallationProvider[] = [feishuResourceInstallation];
export function resourceInstallationView(
  context: Parameters<ResourceInstallationProvider>[0]
): ResourceInstallationView {
  for (const provide of providers) {
    const view = provide(context);
    if (view) return view;
  }
  return {};
}
