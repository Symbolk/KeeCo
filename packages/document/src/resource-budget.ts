import { DocumentError } from './types.js';

let capacity: ((amplification: number) => number) | undefined;
/** Trusted composition only. Each runtime supplies its own capacity calculation. */
export function installDocumentResourceBudget(provider: (amplification: number) => number): void {
  capacity = provider;
}
export function documentByteBudget(amplification = 4): number {
  if (!capacity) throw new DocumentError('document_invalid', '文档宿主尚未装配资源预算。');
  return capacity(amplification);
}

export class DocumentResourceError extends DocumentError {
  override name = 'DocumentResourceError';
}

export function assertDocumentResources(
  bytes: number,
  operation = '文件处理',
  amplification = 4
): void {
  const budget = documentByteBudget(amplification);
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > budget) {
    throw new DocumentResourceError(
      'document_invalid',
      `${operation}需要处理 ${bytes} 字节；按当前可用内存及处理开销，本次可处理 ${budget} 字节。请释放资源或缩小本次操作范围后重试；原文件未修改。`
    );
  }
}
