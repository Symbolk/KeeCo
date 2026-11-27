import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { MemoryStartStage } from '../public';

export const memoryStartStages: Record<MemoryStartStage, string> = {
  plugin: '启用记忆引擎',
  listener: '启动本机服务',
  environment: '准备运行环境',
  launch: '启动记忆引擎进程',
  register: '登记托管服务',
  connect: '连接并授权',
  enable: '启用托管服务'
};

/** What the owner sees while a start runs, in the order the host runs it. */
export const memoryStartSteps: readonly {
  title: string;
  stages: readonly MemoryStartStage[];
}[] = [
  { title: '启用记忆引擎', stages: ['plugin'] },
  { title: '启动本机服务', stages: ['listener'] },
  { title: '启动记忆引擎', stages: ['environment', 'launch', 'register'] },
  { title: '连接并授权', stages: ['connect'] },
  { title: '启用托管服务', stages: ['enable'] }
];

const startFailureTitles: Record<string, string> = {
  engine_unavailable: '记忆引擎未能启用。',
  listener_failed: '本机服务启动失败。',
  archive_changed: '记忆引擎安装包校验未通过，请重新安装应用。',
  environment_failed: '记忆引擎运行环境准备失败。',
  engine_failed: '记忆引擎启动失败',
  process_failed: '记忆引擎进程启动后退出。',
  start_timeout: '记忆引擎未在限定时间内就绪。',
  host_unavailable: 'MCP 宿主尚未就绪，请稍后重试。',
  register_failed: '登记托管记忆服务失败。',
  connect_failed: '连接记忆引擎失败。',
  enable_failed: '启用托管记忆服务失败。',
  catalog_incomplete: '记忆引擎返回的工具不完整。'
};

/** Why a start stopped, in the owner's words, with the upstream code when there is one. */
export function memoryStartFailure(
  failure: { code: string; detail?: string },
  language: string
): { title: string; detail?: string } {
  // The connection of an earlier process could not be confirmed closed. Retrying later is the only way forward.
  if (`${failure.code} ${failure.detail ?? ''}`.includes('cleanup_unconfirmed'))
    return {
      title: interfaceCopy('上一个进程的记忆连接未能确认已关闭，请稍后重试。', {}, language)
    };
  // A host component that already reports a sentence in the interface language is quoted as it is.
  if (failure.detail && /[\u4e00-\u9fff]/.test(failure.detail) && !language.startsWith('en'))
    return { title: failure.detail };
  const known = startFailureTitles[failure.code];
  return {
    title:
      (known && interfaceCopy(known, {}, language)) ??
      memoryCatalogFailure(failure.code) ??
      interfaceCopy('启动失败，请检查服务状态并重试。', {}, language),
    ...(failure.detail && failure.detail !== failure.code ? { detail: failure.detail } : {})
  };
}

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
