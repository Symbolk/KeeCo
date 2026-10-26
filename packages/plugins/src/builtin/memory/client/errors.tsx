import { interfaceCopy } from '@keeco/shared/interfaceCopy';
export const projectMessage = (error: unknown) =>
  error instanceof Error ? error.message : interfaceCopy('操作失败，请重试。');
