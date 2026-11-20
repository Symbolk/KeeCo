import { ApiError } from '@keeco/shared/api/errors';

export function officeFailureMessage(reason: unknown, fallback = '文档操作失败') {
  const code =
    reason instanceof ApiError &&
    reason.body &&
    typeof reason.body === 'object' &&
    'code' in reason.body
      ? reason.body.code
      : undefined;
  if (code === 'unsupported_feature') return '文件含有当前不支持编辑的结构';
  if (code === 'document_state_limit')
    return '文档历史与保存回执已达到本地写入容量上限。请更新 KeeCo 后重试';
  if (code === 'identity_conflict')
    return '同一附件已有多份独立编辑文档，所有内容均已保留。请从原文档入口核对后再合并。';
  if (code === 'operation_invalid' || code === 'invalid_request')
    return '修改内容无法提交，请检查所选内容后重试';
  if (code === 'permission_denied' || code === 'forbidden') return '当前没有操作这份文件的权限';
  return reason instanceof Error ? reason.message : fallback;
}
