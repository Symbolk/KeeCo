import type { PluginDisplayDocument } from '@linkeedeck/plugin-contracts';

/** Admission is computed by the same server catalog as the session chooser. */
export function sessionAvailabilityLabel(document: PluginDisplayDocument): string | undefined {
  switch (document.context.admission) {
    case 'session_available':
      return '会话可用';
    case 'session_unavailable':
      return document.context.configuration === 'required' ? '需要配置' : '会话暂不可用';
    case 'platform_service':
      return document.context.health === 'available' ? '平台服务已加载' : '平台服务未加载';
    default:
      return undefined;
  }
}
