import type { Plugin } from '@keeco/cordis';
import {
  createTencentMeetingConnectionPlugin,
  tencentMeetingProviderDefinition,
  type CaldavAuthOptions,
  type TencentCliAuthOptions
} from '../../connections/tencent-meeting/index.js';

/**
 * `@keeco/plugins/builtin/connectors/tencent-meeting/provider`（§12）。
 * 腾讯会议连接器入口：保留 CLI 登录与 CalDAV 日历两条能力，同时向
 * 新模型注册提供方清单与连接器（过渡桥 §13 由旧插件内部完成）。
 */
export function createTencentMeetingProviderPlugin(options: {
  root: string;
  actor: TencentCliAuthOptions['actor'];
  driver?: TencentCliAuthOptions['driver'];
  calendarApi?: CaldavAuthOptions['api'];
}): Plugin.Object {
  return createTencentMeetingConnectionPlugin(options);
}

export { tencentMeetingProviderDefinition };
