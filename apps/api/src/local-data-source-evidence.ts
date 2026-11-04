import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import {
  dataDirectoryCompletion,
  dataDirectoryCompletionSchema,
  parseDataDirectoryCompletion,
  dataDirectorySchema,
  textDigest,
  versionRefSchema,
  type DataChatTool,
  type DataInvocation
} from '@keeco/plugins/builtin/data';

export const dataSourceScopeSchema = z.strictObject({
  subjectId: z.uuidv7(),
  operationId: z.uuidv7(),
  installationId: z.uuidv7(),
  releaseDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  sessionId: z.uuidv7().optional(),
  collectionId: z.uuidv7().optional()
});
export const dataSourceSnapshotSchema = z.strictObject({
  invocation: dataSourceScopeSchema,
  source: versionRefSchema
});
export type DataSourceSnapshot = z.infer<typeof dataSourceSnapshotSchema>;
export const dataSourceEvidenceSchema = z.union([
  z.strictObject({
    version: z.literal('keeco-data-source-evidence-v1'),
    coverage: z.enum(['sources', 'metadata-only', 'unsupported']),
    invocation: dataSourceScopeSchema,
    sources: z.array(dataSourceSnapshotSchema),
    reason: z.string().optional()
  }),
  z.strictObject({
    version: z.literal('keeco-data-source-evidence-v2'),
    coverage: z.literal('owner-result'),
    invocation: dataSourceScopeSchema,
    sources: z.array(dataSourceSnapshotSchema).length(0)
  }),
  z.strictObject({
    version: z.literal('keeco-data-source-evidence-v3'),
    coverage: z.literal('directory'),
    invocation: dataSourceScopeSchema,
    sources: z.array(dataSourceSnapshotSchema).max(500),
    directory: dataDirectoryCompletionSchema
  })
]);
export const dataMethodOwnerResult = (tool: DataChatTool) =>
  tool === 'data.methods.search' || tool === 'data.methods.read';
export type DataSourceEvidence = z.infer<typeof dataSourceEvidenceSchema>;
export function dataSourceScope(invocation: DataInvocation): DataSourceEvidence['invocation'] {
  const { signal: _signal, ...scope } = invocation;
  return dataSourceScopeSchema.parse(scope);
}
const unsupported = new Set<DataChatTool>(['data.directory.sync']);
const directorySources = (facts: z.infer<typeof dataDirectoryCompletionSchema>) => [
  ...new Map(
    facts.files.map(({ source }) => {
      const row = { invocation: facts.invocation, source };
      return [JSON.stringify(row), row] as const;
    })
  ).values()
];

/** Called only after the ledger authenticates the exact original args/output. */
export function validateDataDirectoryEvidence(
  evidence: DataSourceEvidence,
  args: Record<string, unknown>,
  result: Record<string, unknown>
) {
  if (evidence.coverage !== 'directory') throw new Error('data_directory_evidence_invalid');
  const facts = parseDataDirectoryCompletion(evidence.directory);
  const requested = dataDirectorySchema.parse(args);
  const { collectionId, ...base } = facts.invocation;
  const old = new Map(facts.before.sources.map((file) => [file.path, file]));
  const changes = {
    added: facts.files.filter((file) => !old.has(file.path)).map((file) => file.path),
    modified: facts.files
      .filter(
        (file) => old.has(file.path) && !isDeepStrictEqual(old.get(file.path)!.source, file.source)
      )
      .map((file) => file.path),
    unchanged: facts.files
      .filter((file) => isDeepStrictEqual(old.get(file.path)?.source, file.source))
      .map((file) => file.path),
    removed: facts.before.sources
      .filter((file) => !facts.listing.paths.includes(file.path))
      .map((file) => file.path)
  };
  if (
    !isDeepStrictEqual(base, evidence.invocation) ||
    collectionId !== requested.collectionId ||
    requested.projectPath !== facts.projectPath ||
    requested.recursive !== facts.recursive ||
    requested.dryRun !== facts.dryRun ||
    !isDeepStrictEqual(evidence.sources, directorySources(facts)) ||
    result.dryRun !== facts.dryRun ||
    result.sourceCount !== facts.files.length ||
    !isDeepStrictEqual(result.changes, changes) ||
    !isDeepStrictEqual(result.skipped, facts.listing.skipped) ||
    (facts.after &&
      (result.buildId !== facts.after.buildId ||
        result.state !== 'frozen' ||
        result.originalResourcesDeleted !== false ||
        result.observationDigest !== textDigest(JSON.stringify(facts.after.sources)))) ||
    (!facts.after && (result.buildId !== undefined || result.observationDigest !== undefined))
  )
    throw new Error('data_directory_evidence_invalid');
  return facts;
}
const metadata = new Set<DataChatTool>([
  'data.collection.create',
  'data.collection.list',
  'data.remove',
  'data.build.status',
  'data.build.abort',
  'data.read.close',
  'data.workspace.export.release',
  'data.workspace.retention',
  'data.workspace.collect'
]);
/** Audited control outputs have no original content. Empty source reads are
 * explicit result contracts; an arbitrary empty snapshot never grants coverage. */
export function dataMetadataOnly(tool: DataChatTool, result: Record<string, unknown>): boolean {
  return (
    metadata.has(tool) ||
    (tool === 'data.status' && Array.isArray(result.sources) && result.sources.length === 0) ||
    (tool === 'data.sources' && Array.isArray(result.items) && result.items.length === 0) ||
    (tool === 'data.ingest' && result.status === 'needs_input' && result.files === undefined)
  );
}
export function createDataSourceEvidence(
  tool: DataChatTool,
  invocation: DataInvocation,
  sources: readonly DataSourceSnapshot[],
  result: Record<string, unknown>
): DataSourceEvidence {
  if (tool === 'data.directory.sync') {
    const directory = dataDirectoryCompletion(result);
    if (directory) {
      const expected = directorySources(directory);
      if (sources.some((source) => !expected.some((row) => isDeepStrictEqual(row, source))))
        throw new Error('data_directory_evidence_invalid');
      const evidence = dataSourceEvidenceSchema.parse({
        version: 'keeco-data-source-evidence-v3',
        coverage: 'directory',
        invocation: dataSourceScope(invocation),
        sources: expected,
        directory
      });
      validateDataDirectoryEvidence(
        evidence,
        {
          projectPath: directory.projectPath,
          recursive: directory.recursive,
          dryRun: directory.dryRun,
          ...(directory.invocation.collectionId
            ? { collectionId: directory.invocation.collectionId }
            : {})
        },
        result
      );
      return evidence;
    }
  }
  if (dataMethodOwnerResult(tool))
    return dataSourceEvidenceSchema.parse({
      version: 'keeco-data-source-evidence-v2',
      coverage: 'owner-result',
      invocation: dataSourceScope(invocation),
      sources
    });
  const coverage =
    unsupported.has(tool) ||
    (tool === 'data.workspace.restore' &&
      !sources.some(
        ({ source }) => source.resource.kind === 'keeco' && source.resource.owner === 'data-archive'
      ))
      ? 'unsupported'
      : sources.length
        ? 'sources'
        : dataMetadataOnly(tool, result)
          ? 'metadata-only'
          : 'unsupported';
  return dataSourceEvidenceSchema.parse({
    version: 'keeco-data-source-evidence-v1',
    coverage,
    invocation: dataSourceScope(invocation),
    sources,
    ...(coverage === 'unsupported' ? { reason: 'original_source_coverage_unavailable' } : {})
  });
}
