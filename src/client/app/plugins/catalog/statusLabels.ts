import { interfaceCopy } from '@keeco/shared/interfaceCopy';
/** One vocabulary for plugin cards and details on both application surfaces. */
export const pluginStatusLabels: Record<string, string> = {
  get active() {
    return interfaceCopy('已启用');
  },
  get partially_active() {
    return interfaceCopy('部分可用');
  },
  get activating() {
    return interfaceCopy('启用中');
  },
  get available() {
    return interfaceCopy('可用');
  },
  get bound() {
    return interfaceCopy('已连接');
  },
  get degraded() {
    return interfaceCopy('状态异常');
  },
  get disabled() {
    return interfaceCopy('已停用');
  },
  get failed() {
    return interfaceCopy('失败');
  },
  get healthy() {
    return interfaceCopy('正常');
  },
  get inactive() {
    return interfaceCopy('未启用');
  },
  get installed() {
    return interfaceCopy('已安装');
  },
  get installed_disabled() {
    return interfaceCopy('已安装 · 未启用');
  },
  get installed_enabled() {
    return interfaceCopy('已安装 · 已启用');
  },
  get installing() {
    return interfaceCopy('安装中');
  },
  get 'not-installed'() {
    return interfaceCopy('未安装');
  },
  get pending() {
    return interfaceCopy('等待中');
  },
  get released() {
    return interfaceCopy('已释放');
  },
  get releasing() {
    return interfaceCopy('释放中');
  },
  get revoked() {
    return interfaceCopy('已撤销');
  },
  get unavailable() {
    return interfaceCopy('不可用');
  },
  get unhealthy() {
    return interfaceCopy('异常');
  },
  get unknown() {
    return interfaceCopy('待确认');
  }
};
