import { ApiError, apiProblemCode } from '../../../shared/api/errors';
import { interfaceCopy } from '../../../shared/interfaceCopy';

/** Only known server categories become copy; process output and remote messages are never rendered. */
export function standardPluginFailure(reason: string | null | undefined): string {
  switch (reason) {
    case 'connection_approval_required':
      return interfaceCopy('此版本尚未获得连接授权。请先恢复安装，再保存连接授权并启用。');
    case 'connection_approval_changed':
      return interfaceCopy('连接授权与当前版本不一致。请先恢复安装，再核对并保存连接授权。');
    case 'connection_failed':
      return interfaceCopy(
        '无法连接插件服务或启动插件程序。请检查服务和程序配置，恢复安装后再启用。'
      );
    case 'protocol_incompatible':
      return interfaceCopy('插件服务的协议版本不受当前宿主支持。请核对服务与宿主版本后再启用。');
    case 'credentials_unavailable':
      return interfaceCopy(
        '无法读取已授权的连接凭据。请检查宿主密钥库，或恢复安装后重新保存凭据。'
      );
    case 'host_unavailable':
    case 'owner_unavailable':
      return interfaceCopy('当前宿主无法运行此插件。请检查宿主连接及支持的运行方式。');
    case 'permission_denied':
    case 'unauthorized':
      return interfaceCopy('当前账号没有执行此操作的权限。请检查该插件的授权。');
    case 'package_changed':
    case 'asset_unavailable':
      return interfaceCopy('插件版本或文件已变化。请恢复安装，并重新核对安装版本。');
    case 'cleanup_unconfirmed':
    case 'release_failed':
      return interfaceCopy('尚未确认插件资源已释放。请重试恢复安装；确认完成前不能重新启用。');
    case 'operation_canceled':
      return interfaceCopy('操作已中止。请恢复安装后再试。');
    case 'cas_conflict':
      return interfaceCopy('安装状态已变化。请按刷新后的状态继续操作。');
    case 'operation_pending':
      return interfaceCopy('插件仍有未结束的安装操作。请先恢复安装。');
    default:
      return interfaceCopy('插件操作失败，暂未取得具体原因。请检查运行状态并恢复安装后重试。');
  }
}

export function standardPluginActionFailure(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.status === 0) return interfaceCopy('请求连接中断。请以重新读取的安装状态为准。');
    const body = cause.body as { error?: { reason?: unknown } } | undefined;
    return standardPluginFailure(
      typeof body?.error?.reason === 'string' ? body.error.reason : apiProblemCode(cause)
    );
  }
  return interfaceCopy('操作请求未返回结果。请以重新读取的安装状态为准。');
}
