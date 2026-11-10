import type { DocumentRevisionMetadata } from '@keeco/document';
// Ledger, selection and metadata protocol checks; no model adapter or model calls.
import { expect, it, vi } from 'vitest';
import { runHistorySource, type RunToolEvidence } from '@keeco/agent-runtime';
import type { ReviewScope } from '@keeco/plugins/builtin/office';
import { officeEvidenceAuthorizer } from '../packages/execution-plane/src/office-history-context.js';
import { evidenceFixture } from './fixtures/session-evidence.js';

async function world() {
  const f = await evidenceFixture();
  const source: ReviewScope = {
    documentId: 'document',
    version: 2,
    digest: 'a'.repeat(64),
    format: 'text',
    startCharacter: 10,
    endCharacter: 20,
    intent: 'analyze'
  };
  const current = [structuredClone(source)];
  const original = [structuredClone(source)];
  const result = {
    documentId: source.documentId,
    version: source.version,
    digest: source.digest,
    format: source.format,
    metadata: {
      kind: 'text',
      partial: true,
      startCharacter: 10,
      endCharacter: 20,
      text: 'selection!'
    }
  };
  const entry = {
    ...f.evidence,
    arguments: JSON.stringify({
      operation: 'inspect',
      arguments: { documentId: source.documentId }
    }),
    content: JSON.stringify({ outcome: 'succeeded', result })
  };
  const origin = runHistorySource({ ...f.run, id: entry.runId });
  const receipt: RunToolEvidence = {
    callId: entry.callId,
    tool: entry.tool,
    arguments: { content: entry.arguments, encoding: 'stored-json' },
    result: { content: JSON.stringify(result), encoding: 'stored-json' }
  };
  const runs = {
    getHistorySource: vi.fn(async () => structuredClone(origin)),
    readToolEvidence: vi.fn(async () => structuredClone(receipt))
  };
  const authorize = vi.fn(async (invocation: { runId: string }) =>
    structuredClone(invocation.runId === origin.id ? original : current)
  );
  const metadata = vi.fn<() => Promise<DocumentRevisionMetadata>>(async () => ({
    actor: { tenantId: 'tenant', userId: 'owner' },
    documentId: source.documentId,
    version: source.version,
    digest: source.digest,
    format: 'text' as const,
    recordedAt: new Date(0)
  }));
  const access = officeEvidenceAuthorizer(
    null,
    { readRevisionMetadata: metadata },
    authorize,
    undefined,
    runs
  );
  return {
    ...f,
    source,
    current,
    original,
    entry,
    origin,
    receipt,
    runs,
    authorize,
    metadata,
    access
  };
}

it.each(['same', 'larger'] as const)(
  'reads the original cropped receipt under a %s current selection',
  async (mode) => {
    const f = await world();
    if (mode === 'larger') Object.assign(f.current[0]!, { startCharacter: 0, endCharacter: 30 });
    expect(await f.access(f.run, [f.entry])).toEqual([true]);
    expect(f.runs.getHistorySource).toHaveBeenCalledWith(f.entry.runId);
    expect(f.runs.readToolEvidence).toHaveBeenCalledWith(f.entry.runId, f.entry.callId);
  }
);

it.each([
  'smaller',
  'other-document',
  'other-version',
  'no-original-scope',
  'foreign-owner',
  'foreign-session',
  'receipt',
  'arguments',
  'transact',
  'no-source-id'
] as const)('refuses selected history with %s', async (change) => {
  const f = await world();
  if (change === 'smaller') f.current[0]!.endCharacter = 19;
  if (change === 'other-document') f.current[0]!.documentId = 'other';
  if (change === 'other-version') f.current[0]!.version = 3;
  if (change === 'no-original-scope') f.original.splice(0);
  if (change === 'foreign-owner') Object.assign(f.origin.input.principal!.subject, { id: 'other' });
  if (change === 'foreign-session') f.origin.input.sessionContext!.sessionId = 'other';
  if (change === 'receipt') Object.assign(f.receipt.result, { content: '{}' });
  if (change === 'arguments')
    f.entry.arguments = JSON.stringify({
      operation: 'inspect',
      arguments: { documentId: 'document', extra: 'unverified payload' }
    });
  if (change === 'transact') {
    f.entry.arguments = JSON.stringify({
      operation: 'transact',
      arguments: { documentId: 'document', commands: [{ text: 'full body' }] }
    });
    Object.assign(f.receipt.arguments!, { content: f.entry.arguments });
  }
  if (change === 'no-source-id') f.entry.runId = '';
  const outcome = await f.access(f.run, [f.entry]).catch(() => [false]);
  expect(outcome).not.toEqual([true]);
});

it.each(['scope', 'source-scope', 'receipt', 'origin'] as const)(
  'refuses %s drift during revision metadata read',
  async (change) => {
    const f = await world();
    const metadata = await f.metadata();
    f.metadata.mockImplementation(async () => {
      if (change === 'scope') f.current[0]!.endCharacter = 19;
      if (change === 'source-scope') f.original[0]!.endCharacter = 19;
      if (change === 'receipt') Object.assign(f.receipt.result, { content: '{}' });
      if (change === 'origin') f.origin.input.sessionContext!.digest = 'replaced';
      return metadata;
    });
    const outcome = await f.access(f.run, [f.entry]).catch(() => [false]);
    expect(f.metadata).toHaveBeenCalledTimes(2);
    expect(outcome).not.toEqual([true]);
  }
);

it('rechecks current selection after the original source tail awaits', async () => {
  const f = await world();
  let metadataRead = false;
  const metadata = await f.metadata();
  f.metadata.mockImplementation(async () => {
    metadataRead = true;
    return metadata;
  });
  f.runs.getHistorySource.mockImplementation(async () => {
    if (metadataRead) f.current[0]!.endCharacter = 19;
    return structuredClone(f.origin);
  });
  const outcome = await f.access(f.run, [f.entry]).catch(() => [false]);
  expect(metadataRead).toBe(true);
  expect(outcome).not.toEqual([true]);
});

async function targeted(
  format: 'docx' | 'pdf' | 'pptx' | 'xlsx',
  target: Record<string, unknown>,
  selection: Record<string, unknown>
) {
  const f = await world();
  for (const scope of [f.source, ...f.current, ...f.original]) {
    delete scope.startCharacter;
    delete scope.endCharacter;
    Object.assign(scope, { format }, selection);
  }
  const result = JSON.parse(f.receipt.result.content);
  result.format = format;
  f.entry.content = JSON.stringify({ outcome: 'succeeded', result });
  Object.assign(f.receipt.result, { content: JSON.stringify(result) });
  f.entry.arguments = JSON.stringify({
    operation: 'inspect',
    arguments: { documentId: 'document', target }
  });
  Object.assign(f.receipt.arguments!, { content: f.entry.arguments });
  const originalMetadata = await f.metadata();
  f.metadata.mockResolvedValue({ ...originalMetadata, format });
  return f;
}

it.each([
  ['docx', { blockId: 'p1' }, { blockId: 'p1' }],
  [
    'pdf',
    { page: 1, startCharacter: 10, endCharacter: 20 },
    { page: 1, startCharacter: 10, endCharacter: 20 }
  ],
  ['pdf', { page: 1, annotationId: 'note1' }, { page: 1, annotationId: 'note1' }]
] as const)(
  'accepts original %s inspection target within the sealed selection',
  async (format, target, scope) => {
    const f = await targeted(format, target, scope);
    expect(await f.access(f.run, [f.entry])).toEqual([true]);
  }
);

it('refuses a PPTX target payload ignored by the original inspector', async () => {
  const f = await targeted(
    'pptx',
    { sheetId: 'ARBITRARY_PAYLOAD' },
    { slideId: 's1', elementId: 'e1' }
  );
  expect(await f.access(f.run, [f.entry]).catch(() => [false])).not.toEqual([true]);
});

it.each([
  { sheetId: 's1' },
  { sheetId: 's1', rowStart: 2 },
  { sheetId: 's1', rowStart: 1, columnStart: 1, rowCount: 100, columnCount: 40 }
])('accepts original whole-workbook inspection window %j', async (target) => {
  const f = await targeted('xlsx', target, {});
  expect(await f.access(f.run, [f.entry])).toEqual([true]);
});

it.each([
  { sheetId: 's1', rowStart: 0 },
  { sheetId: 's1', columnCount: 16_385 },
  { sheetId: 's1', cell: 'B2', rowStart: 1 },
  { sheetId: 's1', text: 'unrelated payload' },
  { sheetId: 'arbitrary payload' }
])('refuses malformed whole-workbook inspection window %j', async (target) => {
  const f = await targeted('xlsx', target, {});
  expect(await f.access(f.run, [f.entry]).catch(() => [false])).not.toEqual([true]);
});

it.each(['constructor', '__proto__', 'toString'] as const)(
  'refuses an own %s field hidden among XLSX window keys',
  async (field) => {
    const target = Object.fromEntries([
      ['sheetId', 's1'],
      ['rowStart', 1],
      ['columnStart', 1],
      ['rowCount', 1],
      ['columnCount', 1],
      [field, { payload: 'outside selected arguments' }]
    ]);
    const f = await targeted('xlsx', target, { sheetId: 's1', cell: 'A1' });
    expect(await f.access(f.run, [f.entry]).catch(() => [false])).not.toEqual([true]);
  }
);
