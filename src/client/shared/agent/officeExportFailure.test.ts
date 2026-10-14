import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/errors';
import { describeExportFailure } from './officeExportFailure';

/**
 * E-05 客户端侧：an export rejection maps to one honest human sentence plus a
 * retry verdict. Non-retryable is reserved for failures the same request can
 * never survive (unsupported format / invalid request); everything else heals.
 */

function officeError(status: number, code: string, message?: string): ApiError {
  return new ApiError(status, message ?? code, message ? { code, message } : { code });
}

describe('describeExportFailure', () => {
  it('maps terminal wire codes to non-retryable guidance', () => {
    expect(describeExportFailure(officeError(400, 'unsupported_feature'))).toEqual({
      message: '该文档暂不支持此导出格式。',
      retryable: false
    });
    expect(describeExportFailure(officeError(400, 'document_invalid'))).toEqual({
      message: '文档内容无法解析，导出已停止。',
      retryable: false
    });
    expect(describeExportFailure(officeError(400, 'invalid_request'))).toEqual({
      message: '导出请求无效，请重新发起。',
      retryable: false
    });
  });

  it('recognizes the server diagnosis classes on 5xx bodies', () => {
    expect(
      describeExportFailure(
        officeError(
          503,
          'compute_unavailable',
          'office: export failed: no space left on the target storage'
        )
      )
    ).toEqual({ message: '目标存储空间不足，清理空间后可重试导出。', retryable: true });
    expect(
      describeExportFailure(
        officeError(
          503,
          'unavailable',
          'office: export failed: the attachment store is unreachable'
        )
      )
    ).toEqual({ message: '附件存储暂不可达，请稍后重试导出。', retryable: true });
    expect(
      describeExportFailure(
        officeError(
          503,
          'compute_unavailable',
          'office: export cancelled before completion; nothing was published'
        )
      )
    ).toEqual({ message: '导出已取消，未生成文件。', retryable: true });
  });

  it('treats a dropped connection and an unclassified failure as retryable', () => {
    expect(describeExportFailure(new ApiError(0, '网络中断', { code: 'network' }))).toEqual({
      message: '网络中断，导出未完成，可重试。',
      retryable: true
    });
    expect(describeExportFailure(officeError(503, 'compute_unavailable'))).toEqual({
      message: '导出失败，请稍后重试。',
      retryable: true
    });
  });
});
