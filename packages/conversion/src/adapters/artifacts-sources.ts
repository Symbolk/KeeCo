import type { ArtifactService } from '@keeco/artifacts';
import type { ConversionSourceResolver, SourceDocument } from '../ports.js';
import { ConversionError } from '../types.js';

/**
 * Real `sources` port over the artifacts plane (P21e round 2): owner-checked
 * reads of tenant artifacts with their verified content digests. Mirrors the
 * legacy orchestration AgentAttachmentService contract: the platform resolves
 * attachment ids server-side, construction receives content, never a
 * client-supplied path or an unchecked identifier.
 *
 * Capability boundary (declared, not hidden): this adapter reads TEXT bytes.
 * The repo has no text-extraction engine for binary formats (PDF/Office/OCR);
 * bytes that are not well-formed UTF-8 reject with conversion_source_invalid
 * instead of pretending to convert. Wire an extraction authority in front of
 * this resolver when one lands.
 */

/** Hard per-source byte cap (accumulation bound). */
const MAX_SOURCE_BYTES = 256 * 1024;
/** Legacy per-source extracted-text budget (runes). */
const MAX_SOURCE_RUNES = 56_000;

const notReadable = (): ConversionError =>
  new ConversionError('invalid', 'conversion_source_invalid', '请选择可读取的来源资料。');
const notUsable = (): ConversionError =>
  new ConversionError('invalid', 'conversion_source_invalid', '来源资料无法用于能力转化。');
const unavailable = (): ConversionError =>
  new ConversionError('unavailable', 'conversion_source_unavailable', '来源资料暂不可读取。');

function artifactCode(error: unknown): string {
  return typeof error === 'object' && error !== null
    ? String((error as { code?: unknown }).code ?? '')
    : '';
}

async function readBounded(stream: AsyncIterable<Uint8Array>, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.byteLength;
    if (total > limit) {
      throw new ConversionError(
        'invalid',
        'conversion_source_too_large',
        '来源资料过长，请缩小范围后重试。'
      );
    }
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function createArtifactSourceResolver(artifacts: ArtifactService): ConversionSourceResolver {
  return {
    async resolve(tenantId, userId, attachmentIds): Promise<SourceDocument[]> {
      const documents: SourceDocument[] = [];
      for (const rawId of attachmentIds) {
        const id = rawId.trim();
        if (id === '') throw notReadable();
        let opened: Awaited<ReturnType<ArtifactService['open']>>;
        try {
          opened = await artifacts.open(tenantId, id);
        } catch (error) {
          const code = artifactCode(error);
          if (code === 'artifact_not_found' || code === 'artifact_gone') throw notReadable();
          throw unavailable();
        }
        const { record, stream } = opened;
        // Owner-checked like the legacy attachment service: a foreign
        // artifact is indistinguishable from a missing one.
        if (record.createdBy !== userId) throw notReadable();
        if (record.digest === null) throw unavailable();
        const bytes = await readBounded(stream, MAX_SOURCE_BYTES).catch((error: unknown) => {
          if (error instanceof ConversionError) throw error;
          throw unavailable();
        });
        let text: string;
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          throw notUsable();
        }
        const runes = Array.from(text);
        const contextTruncated = runes.length > MAX_SOURCE_RUNES;
        documents.push({
          id: record.id,
          name: record.name,
          mediaType: record.mediaType,
          contentDigest: record.digest,
          content: contextTruncated ? runes.slice(0, MAX_SOURCE_RUNES).join('') : text,
          contextTruncated
        });
      }
      return documents;
    }
  };
}
