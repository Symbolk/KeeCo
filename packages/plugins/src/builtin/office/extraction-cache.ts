import type { AttachmentTextExtraction, OfficeFormat } from '@keeco/office';

/** Derived, process-local parser results. A cache key is not a resource ID or access grant.
 * Callers must obtain authorized source bytes before every lookup. Limits count the
 * complete UTF-8 JSON payload, including sheets, rather than only extracted text. */
export class OfficeExtractionCache {
  private readonly entries = new Map<string, { value: AttachmentTextExtraction; bytes: number }>();
  private bytes = 0;

  constructor(
    private readonly limits = { entries: 32, bytes: 8 * 1024 * 1024, entryBytes: 1024 * 1024 }
  ) {}

  private key(format: OfficeFormat, digest: string, parserVersion: string) {
    return JSON.stringify([format, parserVersion, digest]);
  }

  get(format: OfficeFormat, digest: string, parserVersion: string) {
    const key = this.key(format, digest, parserVersion);
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return structuredClone(entry.value);
  }

  remember(format: OfficeFormat, value: AttachmentTextExtraction) {
    const key = this.key(format, value.contentDigest, value.parserVersion);
    const previous = this.entries.get(key);
    if (previous) {
      this.entries.delete(key);
      this.bytes -= previous.bytes;
    }
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (bytes > this.limits.entryBytes || bytes > this.limits.bytes || this.limits.entries < 1)
      return;
    while (this.entries.size >= this.limits.entries || this.bytes + bytes > this.limits.bytes) {
      const oldest = this.entries.keys().next().value!;
      this.bytes -= this.entries.get(oldest)!.bytes;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { value: structuredClone(value), bytes });
    this.bytes += bytes;
  }

  clear() {
    this.entries.clear();
    this.bytes = 0;
  }
}
