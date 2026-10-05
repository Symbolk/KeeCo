import { apiErrorFromResponse, apiQuery, apiRequest, apiResponse } from './client';
import type { AgentAttachmentTextWindow, AgentAttachmentView } from './types';

export function uploadAgentAttachment(file: File): Promise<AgentAttachmentView> {
  const form = new FormData();
  form.append('file', file, file.name);
  return apiRequest<AgentAttachmentView>('/api/self/v1/agent-attachments', {
    rawBody: form
  });
}

export function getAgentAttachment(attachmentId: string): Promise<AgentAttachmentView> {
  return apiQuery<AgentAttachmentView>('/api/self/v1/agent-attachments/detail', {
    query: { attachmentId }
  });
}

export function getAgentAttachmentTextWindow(
  attachmentId: string,
  contentDigest: string,
  parseDigest: string,
  offset: number,
  limit = 20_000
): Promise<AgentAttachmentTextWindow> {
  return apiQuery<AgentAttachmentTextWindow>('/api/self/v1/agent-attachments/text', {
    query: { attachmentId, contentDigest, parseDigest, offset, limit }
  });
}

export function retryAgentAttachmentParsing(attachmentId: string): Promise<AgentAttachmentView> {
  return apiRequest<AgentAttachmentView>('/api/self/v1/agent-attachments/parse/retry', {
    method: 'POST',
    query: { attachmentId }
  });
}

/** Stored bytes for an in-page preview; callers bound the size by metadata first. */
export async function readAgentAttachmentBlob(
  attachmentId: string,
  signal?: AbortSignal
): Promise<Blob> {
  const response = await apiResponse('/api/self/v1/agent-attachments/download', {
    method: 'GET',
    query: { attachmentId },
    signal
  });
  if (!response.ok) throw await apiErrorFromResponse(response);
  return response.blob();
}

// Downloads use the same authenticated, client-scoped transport as metadata.
// Navigating to the API URL loses those headers and replaces the collaboration.
export async function downloadAgentAttachment(attachmentId: string, name?: string): Promise<void> {
  const filename = name ?? (await getAgentAttachment(attachmentId)).name;
  const response = await apiResponse('/api/self/v1/agent-attachments/download', {
    method: 'GET',
    query: { attachmentId }
  });
  if (!response.ok) throw await apiErrorFromResponse(response);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
