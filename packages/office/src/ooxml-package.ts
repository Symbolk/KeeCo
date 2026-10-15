import { MAX_DOCUMENT_BYTES } from '@keeco/document';
import {
  OfficeError,
  parseZip,
  readPartBytes,
  replaceZipParts,
  writeZip,
  type KernelHost
} from '@keeco/office-kernel';
import { createNodeHost } from '@keeco/office-kernel/node-host';

/** One bounded OPC package. Unchanged local records remain byte-for-byte intact. */
export class OoxmlPackage {
  private readonly archive;
  private readonly host: KernelHost;

  constructor(
    private readonly content: Uint8Array,
    host: KernelHost = createNodeHost()
  ) {
    if (content.length === 0 || content.length > MAX_DOCUMENT_BYTES)
      throw new OfficeError('packageRejected', 'Office package exceeds the document size limit.');
    this.archive = parseZip(content);
    this.host = host;
  }

  has(name: string): boolean {
    return this.archive.entries.some((entry) => entry.name === name);
  }

  names(): string[] {
    return this.archive.entries.map((entry) => entry.name);
  }

  part(name: string): Uint8Array {
    const entry = this.archive.entries.find((item) => item.name === name);
    if (!entry) throw new OfficeError('packageInvalid', `Office package is missing ${name}.`);
    return Buffer.from(readPartBytes(entry, this.host));
  }

  replace(name: string, replacement: Uint8Array): Uint8Array {
    this.part(name);
    return this.replaceParts({ [name]: replacement });
  }

  replaceParts(replacements: Record<string, Uint8Array>): Uint8Array {
    const changed: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>;
    for (const [name, replacement] of Object.entries(replacements)) {
      if (replacement.length > MAX_DOCUMENT_BYTES)
        throw new OfficeError('packageRejected', 'Office part exceeds the document size limit.');
      if (this.has(name) && Buffer.from(this.part(name)).equals(Buffer.from(replacement))) continue;
      changed[name] = replacement;
    }
    if (Object.keys(changed).length === 0) return this.content;
    const updated = writeZip(replaceZipParts(this.archive, changed).zip);
    if (updated.length > MAX_DOCUMENT_BYTES)
      throw new OfficeError('packageRejected', 'Office package exceeds the document size limit.');
    return updated;
  }

  removeParts(names: readonly string[]): Uint8Array {
    const removed = new Set(names);
    if (removed.size !== names.length || removed.size === 0)
      throw new OfficeError('operationInvalid', 'Office part removal list is invalid.');
    for (const name of removed) this.part(name);
    const updated = writeZip({
      entries: this.archive.entries.filter((entry) => !removed.has(entry.name)),
      comment: this.archive.comment
    });
    if (updated.length > MAX_DOCUMENT_BYTES)
      throw new OfficeError('packageRejected', 'Office package exceeds the document size limit.');
    return updated;
  }
}
