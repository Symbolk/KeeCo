import type { CallCorrelationRecord } from '@keeco/harness';
import type { ReviewScope } from '@keeco/plugins/builtin/office';

const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

export function wholeDocumentEdit(scope: ReviewScope): boolean {
  return (
    scope.intent === 'edit' &&
    ![
      'slideId',
      'elementId',
      'blockId',
      'sheetId',
      'cell',
      'range',
      'startCharacter',
      'endCharacter',
      'page',
      'region',
      'annotationId'
    ].some((key) => Boolean(scope[key as keyof ReviewScope])) &&
    !scope.reviewAnnotations?.length
  );
}

/** Advance only through this Run's durable successful direct-write receipts.
 * No model baseline, current-head lookup, parent Run or proposal can widen a
 * sealed selection. The Office store still checks the resulting revision under
 * its document lock, so an intervening human/other-agent edit stops the chain.
 */
export function continueOfficeEdits(
  scopes: readonly ReviewScope[],
  runId: string,
  calls: readonly CallCorrelationRecord[]
): ReviewScope[] {
  return scopes.map((scope) => {
    if (!wholeDocumentEdit(scope)) return scope;
    let current = scope;
    const revisions = calls
      .flatMap((call) => {
        if (call.runId !== runId || call.receipt?.outcome !== 'succeeded' || !record(call.intent))
          return [];
        let args: unknown = call.intent.arguments;
        if (call.providerOrTool === 'session.office') {
          if (!record(args) || args.operation !== 'transact') return [];
          args = args.arguments;
        } else if (call.providerOrTool === 'office.transact') {
          // Native Office tools use the same outer {arguments} envelope as
          // their published MCP schema. Do not mistake it for document args.
          if (!record(args) || Object.keys(args).some((key) => key !== 'arguments')) return [];
          args = args.arguments;
        } else return [];
        let result: unknown = call.receipt.result;
        if (record(result) && result.isError === false) {
          if (record(result.value)) result = result.value;
          else if (
            Array.isArray(result.content) &&
            result.content.length === 1 &&
            record(result.content[0]) &&
            result.content[0].type === 'text'
          ) {
            try {
              result = JSON.parse(String(result.content[0].text));
            } catch {
              return [];
            }
          }
        }
        if (
          !record(args) ||
          !record(result) ||
          result.isError === true ||
          args.documentId !== scope.documentId ||
          result.documentId !== scope.documentId ||
          result.format !== scope.format ||
          ['proposalId', 'candidate', 'status', 'reviewScopes'].some((key) => key in result) ||
          !Number.isSafeInteger(args.baseVersion) ||
          result.version !== Number(args.baseVersion) + 1 ||
          typeof args.baseDigest !== 'string' ||
          typeof result.digest !== 'string' ||
          !/^[a-f0-9]{64}$/.test(result.digest)
        )
          return [];
        return [
          {
            baseVersion: args.baseVersion as number,
            baseDigest: args.baseDigest,
            version: result.version as number,
            digest: result.digest
          }
        ];
      })
      .sort((a, b) => a.baseVersion - b.baseVersion);
    for (const revision of revisions) {
      if (revision.baseVersion === current.version && revision.baseDigest === current.digest)
        current = { ...current, version: revision.version, digest: revision.digest };
    }
    return current;
  });
}
