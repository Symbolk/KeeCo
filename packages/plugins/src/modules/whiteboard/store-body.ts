import type { Whiteboard } from './model.js';

/** Keep the original bounded document and operation receipts in both stores. */
export function serializeWhiteboard(board: Whiteboard): string {
  const body = JSON.stringify(board);
  if (Buffer.byteLength(body) > 12_000_000)
    throw Object.assign(new Error('白板容量已达上限，请先导出或拆分白板。'), { statusCode: 413 });
  return body;
}
