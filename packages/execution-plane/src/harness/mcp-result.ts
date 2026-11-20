import type { RunRecord, ModelContentPart } from '@keeco/agent-runtime';
import type { ModelOutputWriter } from '@keeco/model-gateway';

/** Convert MCP inline media into owned attachments before journaling model history. */
export async function modelMcpResult(
  value: Record<string, unknown>,
  run: RunRecord,
  write?: ModelOutputWriter,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  const result = value['result'];
  if (
    !result ||
    typeof result !== 'object' ||
    !('content' in result) ||
    !Array.isArray(result.content)
  )
    return value;
  const media: ModelContentPart[] = [];
  const indices = new Map<string, number>();
  const attachment = (type: 'image' | 'audio', mimeType: string, data: string) => {
    const key = `${mimeType}:${data}`;
    let index = indices.get(key);
    if (index === undefined) {
      media.push({ type, source: { kind: 'inline', data, mediaType: mimeType } });
      index = media.length;
      indices.set(key, index);
    }
    return write
      ? `MCP ${type}: attachment ${index}`
      : `MCP ${type} unavailable: attachment writer is not configured. Use text evidence.`;
  };
  // Some peers duplicate screenshots as data URLs inside their formatted JSON
  // text or structuredContent. Strip those copies too, preserving one attachment.
  const normalize = (part: unknown): unknown => {
    if (typeof part === 'string')
      return part.replace(
        /data:((image|audio)\/[^;,\s"\\]+);base64,([A-Za-z0-9+/=]+)/g,
        (_url, mime: string, type: 'image' | 'audio', data: string) => attachment(type, mime, data)
      );
    if (Array.isArray(part)) return part.map(normalize);
    if (!part || typeof part !== 'object') return part;
    if (
      'type' in part &&
      (part.type === 'image' || part.type === 'audio') &&
      'data' in part &&
      'mimeType' in part
    ) {
      if (typeof part.data !== 'string' || typeof part.mimeType !== 'string')
        throw new Error('mcp_media_invalid');
      return { type: 'text', text: attachment(part.type, part.mimeType, part.data) };
    }
    return Object.fromEntries(Object.entries(part).map(([key, item]) => [key, normalize(item)]));
  };
  const normalized = { ...value, result: normalize(result) };
  if (!media.length) return value;
  if (!write) return normalized;
  const principal = run.binding?.principal ?? run.input.principal;
  if (!principal || principal.subject.kind !== 'user') throw new Error('mcp_media_user_required');
  const stored = await write(
    { tenantId: principal.tenantId, userId: principal.subject.id },
    { content: null, toolCalls: [], contentParts: media },
    signal
  );
  return { ...normalized, modelContentParts: stored.contentParts };
}
