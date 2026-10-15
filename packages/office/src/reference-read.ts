import type { SessionDocumentReference } from '@keeco/contracts';
import type { DocumentDraftSnapshot, DocumentRevision } from '@keeco/document';
import type { ComputeJob } from './worker-host.js';
import { resolveFormat, isSourceFormat } from './formats.js';
import { invalidRequest, reviewScope } from './errors.js';
import { reviewScopeValid, xlsxRangeBounds, type ReviewScope } from './review-scope.js';
import { scopedOfficeMetadata } from './scoped-view.js';

interface Reader {
  current(): DocumentRevision;
  revision(version: number): Promise<DocumentRevision>;
  draftSnapshot(id: string): Promise<DocumentDraftSnapshot>;
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Citation reads never accept an inspected source into the editable session. */
export async function readOfficeReference(
  reader: Reader,
  reference: SessionDocumentReference,
  offset: number,
  compute: (job: ComputeJob) => Promise<{ document: Uint8Array; metadata: unknown }>
): Promise<Record<string, unknown>> {
  const selection = reference.selection;
  const { name: _name, label: _label, attachmentId: _attachmentId, ...anchor } = selection;
  const scope: ReviewScope = {
    documentId: selection.documentId,
    version: selection.version,
    digest: selection.digest,
    format: selection.format,
    intent: 'analysis'
  };
  Object.assign(
    scope,
    Object.fromEntries(Object.entries(anchor).filter(([, value]) => value !== undefined))
  );
  if (!reviewScopeValid(scope)) throw reviewScope('office: citation location is invalid');
  const head = reader.current();
  let source: DocumentRevision;
  let snapshot: DocumentDraftSnapshot | undefined;
  if (reference.snapshotId) {
    snapshot = await reader.draftSnapshot(reference.snapshotId);
    const base = await reader.revision(snapshot.baseVersion);
    if (
      snapshot.documentId !== selection.documentId ||
      snapshot.baseVersion !== selection.version ||
      snapshot.digest !== selection.digest ||
      snapshot.baseDigest !== reference.savedDigest ||
      snapshot.draftSequence !== reference.draftSequence ||
      snapshot.baseDigest !== base.digest
    )
      throw reviewScope('office: citation snapshot does not match');
    source = {
      ...base,
      content: snapshot.content,
      digest: snapshot.digest,
      format: snapshot.format
    };
  } else {
    if (reference.savedDigest !== undefined) throw reviewScope();
    source = await reader.revision(selection.version);
  }
  const format = resolveFormat(source.content, source.format);
  if (
    source.id !== selection.documentId ||
    source.version !== selection.version ||
    source.digest !== selection.digest ||
    format !== selection.format
  )
    throw reviewScope('office: citation source does not match');
  const job: ComputeJob = { operation: 'inspect', format, content: source.content };
  const coverage: Record<string, unknown> = { offset, complete: true };
  if (isSourceFormat(format)) {
    const start = selection.startCharacter ?? 0,
      end = selection.endCharacter;
    if (end !== undefined && start + offset >= end) throw invalidRequest();
    job.sourceOffset = start + offset;
  } else if (format === 'xlsx') {
    let sheetId = selection.sheetId;
    let bounds = xlsxRangeBounds(selection.cell ?? selection.range ?? '');
    let localOffset = offset;
    let totalWindows: number;
    if (!bounds) {
      const catalog = await compute({ ...job, sheetCatalogOnly: true });
      if (!record(catalog.metadata) || !Array.isArray(catalog.metadata['sheets']))
        throw reviewScope();
      const sheets = catalog.metadata['sheets'].filter(
        (sheet) => record(sheet) && (!sheetId || sheet['sheetId'] === sheetId)
      );
      totalWindows = 0;
      for (const sheet of sheets) {
        if (
          !record(sheet) ||
          typeof sheet['sheetId'] !== 'string' ||
          !Number.isSafeInteger(sheet['rowCount']) ||
          !Number.isSafeInteger(sheet['columnCount'])
        )
          throw reviewScope();
        const bottom = Math.max(1, sheet['rowCount'] as number),
          right = Math.max(1, sheet['columnCount'] as number);
        const count = Math.ceil(bottom / 50) * Math.ceil(right / 20);
        if (!bounds && offset >= totalWindows && offset < totalWindows + count) {
          bounds = { top: 1, left: 1, bottom, right };
          sheetId = sheet['sheetId'];
          localOffset = offset - totalWindows;
        }
        totalWindows += count;
      }
      if (!bounds || !sheetId || offset >= totalWindows)
        throw reviewScope('office: worksheet source is unavailable');
    } else {
      if (!sheetId) throw reviewScope();
      totalWindows =
        Math.ceil((bounds.right - bounds.left + 1) / 20) *
        Math.ceil((bounds.bottom - bounds.top + 1) / 50);
    }
    const columns = Math.ceil((bounds.right - bounds.left + 1) / 20);
    const rows = Math.ceil((bounds.bottom - bounds.top + 1) / 50);
    if (localOffset >= columns * rows) throw invalidRequest();
    const top = bounds.top + Math.floor(localOffset / columns) * 50;
    const left = bounds.left + (localOffset % columns) * 20;
    const window = {
      sheetId,
      rowStart: top,
      columnStart: left,
      rowCount: Math.min(50, bounds.bottom - top + 1),
      columnCount: Math.min(20, bounds.right - left + 1)
    };
    job.sheetTarget = JSON.stringify(window);
    coverage['window'] = window;
    coverage['complete'] = totalWindows === 1;
    if (offset + 1 < totalWindows) coverage['nextOffset'] = offset + 1;
  } else if (format === 'pdf') {
    if (offset !== 0) throw invalidRequest();
    if (selection.page)
      job.pdfTarget = JSON.stringify({
        page: selection.page,
        ...(selection.region ? { region: selection.region } : {})
      });
  } else if (offset !== 0) throw invalidRequest();
  const result = await compute(job);
  let metadata: unknown = result.metadata;
  if (isSourceFormat(format)) {
    if (
      !record(metadata) ||
      typeof metadata['characterCount'] !== 'number' ||
      typeof metadata['text'] !== 'string'
    )
      throw reviewScope();
    const requestedEnd = selection.endCharacter ?? metadata['characterCount'];
    if (
      requestedEnd > metadata['characterCount'] ||
      (selection.startCharacter ?? 0) + offset > requestedEnd
    )
      throw reviewScope();
    scope.endCharacter = requestedEnd;
  }
  const narrow = Boolean(
    selection.blockId ||
    selection.slideId ||
    selection.elementId ||
    selection.sheetId ||
    isSourceFormat(format) ||
    selection.page
  );
  if (narrow) metadata = scopedOfficeMetadata(metadata, [scope]);
  else if (format === 'xlsx' && record(metadata) && Array.isArray(metadata['sheets']))
    metadata = {
      ...metadata,
      sheets: metadata['sheets'].filter(
        (sheet) =>
          record(sheet) && sheet['sheetId'] === (coverage['window'] as { sheetId: string }).sheetId
      )
    };
  if (!record(metadata)) throw reviewScope('office: source view is unavailable');
  if (isSourceFormat(format)) {
    const end = metadata['endCharacter'];
    const requestedEnd = scope.endCharacter!;
    if (
      typeof end !== 'number' ||
      (end <= (selection.startCharacter ?? 0) + offset && requestedEnd !== 0)
    )
      throw reviewScope();
    coverage['complete'] = offset === 0 && end === requestedEnd;
    if (end < requestedEnd) coverage['nextOffset'] = end - (selection.startCharacter ?? 0);
  }
  if (
    format === 'docx' &&
    Array.isArray(metadata['blocks']) &&
    metadata['blocks'].some((block) => record(block) && block['truncated'] === true)
  )
    coverage['complete'] = false;
  if (
    format === 'xlsx' &&
    Array.isArray(metadata['sheets']) &&
    metadata['sheets'].some(
      (sheet) =>
        record(sheet) &&
        Array.isArray(sheet['cells']) &&
        sheet['cells'].some((cell) => record(cell) && cell['truncated'] === true)
    )
  )
    coverage['complete'] = false;
  if (
    format === 'pdf' &&
    (metadata['truncated'] === true ||
      (Array.isArray(metadata['pages']) &&
        metadata['pages'].some(
          (page) =>
            record(page) &&
            (page['truncated'] === true ||
              (record(page['textLayer']) && page['textLayer']['truncated'] === true))
        )))
  )
    coverage['complete'] = false;
  return {
    documentId: source.id,
    version: source.version,
    digest: source.digest,
    format,
    sourceName: source.sourceName,
    metadata,
    referenceCoverage: coverage,
    referenceKind: snapshot ? 'draft' : 'saved',
    currentVersion: head.version,
    historical: !snapshot && source.version !== head.version,
    ...(snapshot
      ? {
          snapshot: true,
          snapshotId: snapshot.id,
          savedDigest: snapshot.baseDigest,
          draftSequence: snapshot.draftSequence
        }
      : {})
  };
}
