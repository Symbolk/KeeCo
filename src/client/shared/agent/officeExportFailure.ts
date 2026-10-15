import { apiProblemCode, ApiError } from '../api/errors';

/**
 * E-05: turn an export rejection into an honest, diagnosable human message.
 * Export is read-only — the source document is never dirtied by a failure —
 * so `retryable` only marks rejections the same request can never survive
 * (unsupported format / invalid request), never "maybe unsafe to retry".
 */

export interface ExportFailureView {
  message: string;
  retryable: boolean;
}

export function describeExportFailure(reason: unknown): ExportFailureView {
  const code = reason instanceof ApiError ? apiProblemCode(reason) : undefined;
  const raw = reason instanceof Error && reason.message ? reason.message : '';
  if (code === 'unsupported_feature')
    return { message: '该文档暂不支持此导出格式。', retryable: false };
  if (code === 'document_invalid')
    return { message: '文档内容无法解析，导出已停止。', retryable: false };
  if (code === 'invalid_request')
    return { message: '导出请求无效，请重新发起。', retryable: false };
  if (/no space left/i.test(raw))
    return { message: '目标存储空间不足，清理空间后可重试导出。', retryable: true };
  if (/unreachable|econnrefused|etimedout|network/i.test(raw))
    return { message: '附件存储暂不可达，请稍后重试导出。', retryable: true };
  if (/cancelled/i.test(raw)) return { message: '导出已取消，未生成文件。', retryable: true };
  if (reason instanceof ApiError && reason.status === 0)
    return { message: '网络中断，导出未完成，可重试。', retryable: true };
  return { message: '导出失败，请稍后重试。', retryable: true };
}
