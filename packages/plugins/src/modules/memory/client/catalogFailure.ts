import { interfaceCopy } from '@keeco/shared/interfaceCopy';

export function memoryCatalogFailure(reason: string | null | undefined): string | undefined {
  switch (reason) {
    case 'memory_target_changed':
      return interfaceCopy('本机记忆服务地址已变化，请刷新并核对地址后重试。');
    case 'linkeemem_managed_by_plugin':
      return interfaceCopy('请在 LinkeeMem 插件中管理这个连接。');
    case 'memory_discovery_failed':
      return interfaceCopy('无法检测本机记忆服务，请重试。');
    case 'memory_client_failed':
      return interfaceCopy('未能连接本机 LinkeeMem，请检查服务和连接授权后重试。');
    case 'memory_install_failed':
      return interfaceCopy('LinkeeMem 安装失败。请检查安装权限和插件版本后重试。');
    case 'memory_listener_failed':
      return interfaceCopy('插件已安装，但对外服务启动失败。请检查本机监听端口后重试启动。');
    case 'memory_engine_failed':
      return interfaceCopy('插件已安装，但记忆引擎启动失败。请检查宿主运行状态后重试启动。');
    case 'memory_server_unavailable':
      return interfaceCopy('插件已安装，当前宿主尚未配置记忆服务端。');
  }
}
