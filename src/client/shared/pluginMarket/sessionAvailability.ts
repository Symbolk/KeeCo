import { isLingjiPlugin } from './pluginCapabilities';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { PluginDisplayDocument } from './display';

/** Admission is computed by the same server catalog as the session chooser. */
export function sessionAvailabilityLabel(document: PluginDisplayDocument): string | undefined {
  if (document.context.installation === 'not-installed') return interfaceCopy('未安装');
  if (document.lifecycle?.action === 'enable') return interfaceCopy('已停用');
  if (isLingjiPlugin(document) && document.context.health === 'available')
    return interfaceCopy('已内置');
  switch (document.context.admission) {
    case 'session_available':
      return interfaceCopy('会话可用');
    case 'session_unavailable':
      return document.context.configuration === 'required'
        ? interfaceCopy('需要配置')
        : interfaceCopy('会话暂不可用');
    case 'platform_service':
      return document.context.health === 'available'
        ? interfaceCopy('已安装')
        : interfaceCopy('暂不可用');
    default:
      return undefined;
  }
}
