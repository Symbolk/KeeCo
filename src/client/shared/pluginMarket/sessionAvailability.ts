import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { PluginDisplayDocument } from './display';

/** Admission is computed by the same server catalog as the session chooser. */
export function sessionAvailabilityLabel(document: PluginDisplayDocument): string | undefined {
  switch (document.context.admission) {
    case 'session_available':
      return interfaceCopy('会话可用');
    case 'session_unavailable':
      return document.context.configuration === 'required'
        ? interfaceCopy('需要配置')
        : interfaceCopy('会话暂不可用');
    case 'platform_service':
      return document.context.health === 'available'
        ? interfaceCopy('平台服务已加载')
        : interfaceCopy('平台服务未加载');
    default:
      return undefined;
  }
}
