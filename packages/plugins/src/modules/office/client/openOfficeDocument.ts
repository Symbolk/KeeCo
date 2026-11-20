export interface OpenOfficeDocumentRequest {
  documentId: string;
  name: string;
}

export function readOpenOfficeDocument(state: unknown): OpenOfficeDocumentRequest | null {
  if (!state || typeof state !== 'object') return null;
  const file = (state as { openOfficeDocument?: unknown }).openOfficeDocument;
  if (!file || typeof file !== 'object') return null;
  const documentId = (file as { documentId?: unknown }).documentId;
  const name = (file as { name?: unknown }).name;
  if (
    typeof documentId !== 'string' ||
    documentId === '' ||
    typeof name !== 'string' ||
    name === ''
  )
    return null;
  return { documentId, name };
}
