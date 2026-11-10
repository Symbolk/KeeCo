import { isDeepStrictEqual } from 'node:util';
import { sameLocalOwnerExecutionAuthority } from '@keeco/contracts';
import type { RunHistorySource, RunStore, SessionToolEvidence } from '@keeco/agent-runtime';
import { reviewScopeValid, xlsxRangeBounds, type ReviewScope } from '@keeco/plugins/builtin/office';
import type { authorizeSessionOffice } from './collaboration-office.js';
import { sessionEvidenceMatchesReceipt } from './memory-evidence-lineage.js';

export type OfficeHistoryEntry = Pick<SessionToolEvidence, 'tool' | 'arguments' | 'content'> &
  Partial<Pick<SessionToolEvidence, 'runId' | 'callId'>>;
export type OfficeHistoryLedger = Pick<RunStore, 'getHistorySource' | 'readToolEvidence'>;

/** Every restriction on the current selection must also contain the original
 * executor's sealed selection. Intents do not widen read access. */
function contains(current: ReviewScope, original: ReviewScope): boolean {
  if (
    ['documentId', 'version', 'digest', 'format'].some(
      (key) => current[key as keyof ReviewScope] !== original[key as keyof ReviewScope]
    )
  )
    return false;
  for (const key of ['slideId', 'elementId', 'blockId', 'sheetId', 'page', 'annotationId'] as const)
    if (current[key] && current[key] !== original[key]) return false;
  if (
    (current.endCharacter ?? 0) > 0 &&
    (!original.endCharacter ||
      (original.startCharacter ?? 0) < (current.startCharacter ?? 0) ||
      original.endCharacter > current.endCharacter!)
  )
    return false;
  if (current.cell || current.range) {
    const outer = xlsxRangeBounds(current.cell || current.range!);
    const inner = xlsxRangeBounds(original.cell || original.range || '');
    if (
      !outer ||
      !inner ||
      inner.top < outer.top ||
      inner.left < outer.left ||
      inner.bottom > outer.bottom ||
      inner.right > outer.right
    )
      return false;
  }
  if (current.region && current.region.coordinateSpace) {
    const a = current.region,
      b = original.region;
    if (
      !b ||
      a.coordinateSpace !== b.coordinateSpace ||
      b.xMinPt < a.xMinPt ||
      b.yMinPt < a.yMinPt ||
      b.xMaxPt > a.xMaxPt ||
      b.yMaxPt > a.yMaxPt
    )
      return false;
  }
  return true;
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Inspection arguments may be returned verbatim by agent.result. Do not
 * authorize arbitrary extra payload fields just because the result was cropped. */
function inspectionArguments(
  invocation: Record<string, unknown>,
  scopes: readonly ReviewScope[]
): boolean {
  if (
    invocation.operation !== 'inspect' ||
    !object(invocation.arguments) ||
    Object.keys(invocation).some((key) => !['operation', 'arguments'].includes(key))
  )
    return false;
  const format = scopes[0]?.format;
  const id = (value: unknown): value is string =>
    typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,256}$/.test(value);
  return Object.entries(invocation.arguments).every(([key, value]) => {
    if (key === 'documentId')
      return id(value) && scopes.every((scope) => scope.documentId === value);
    if (key === 'slideId')
      return (
        format === 'pptx' &&
        id(value) &&
        scopes.some((scope) => !scope.slideId || scope.slideId === value)
      );
    if (key === 'sourceOffset')
      return (
        ['text', 'code', 'markdown'].includes(format ?? '') &&
        Number.isSafeInteger(value) &&
        scopes.some(
          (scope) =>
            Number(value) >= (scope.startCharacter ?? 0) &&
            Number(value) < (scope.endCharacter ?? 0)
        )
      );
    if (key !== 'target' || !object(value)) return false;
    if (format === 'docx')
      return (
        Object.keys(value).length === 1 &&
        id(value.blockId) &&
        scopes.some((scope) => !scope.blockId || scope.blockId === value.blockId)
      );
    if (format === 'pdf') {
      if (
        Object.keys(value).some(
          (field) =>
            !['page', 'region', 'annotationId', 'startCharacter', 'endCharacter'].includes(field)
        ) ||
        !Number.isSafeInteger(value.page) ||
        Number(value.page) < 1 ||
        (value.annotationId !== undefined && !id(value.annotationId)) ||
        (value.region !== undefined &&
          (!object(value.region) ||
            Object.keys(value.region).some(
              (field) =>
                !['coordinateSpace', 'xMinPt', 'yMinPt', 'xMaxPt', 'yMaxPt'].includes(field)
            )))
      )
        return false;
      const target = {
        documentId: scopes[0]!.documentId,
        version: scopes[0]!.version,
        digest: scopes[0]!.digest,
        format,
        ...value
      } as ReviewScope;
      return reviewScopeValid(target) && scopes.some((scope) => contains(scope, target));
    }
    if (
      format !== 'xlsx' ||
      typeof value.sheetId !== 'string' ||
      !/^s[1-9][0-9]*$/.test(value.sheetId)
    )
      return false;
    const matching = scopes.filter((scope) => !scope.sheetId || scope.sheetId === value.sheetId);
    if (!matching.length) return false;
    let bounds: ReturnType<typeof xlsxRangeBounds>;
    if (value.cell !== undefined) {
      if (
        Object.keys(value).some((field) => !['sheetId', 'cell'].includes(field)) ||
        !id(value.cell)
      )
        return false;
      bounds = xlsxRangeBounds(value.cell);
    } else {
      const limits = {
        rowStart: 1_048_576,
        columnStart: 16_384,
        rowCount: 1_048_576,
        columnCount: 16_384
      };
      if (
        Object.keys(value).some((field) => field !== 'sheetId' && !Object.hasOwn(limits, field)) ||
        Object.entries(limits).some(
          ([field, maximum]) =>
            value[field] !== undefined &&
            (!Number.isSafeInteger(value[field]) ||
              Number(value[field]) < 1 ||
              Number(value[field]) > maximum)
        )
      )
        return false;
      const narrowed = scopes.every((scope) => Boolean(scope.sheetId || scope.cell || scope.range));
      // The selected-sheet gateway has a bounded explicit window. A whole-
      // workbook scope uses the original format reader's optional/default window.
      if (
        narrowed &&
        (Object.keys(limits).some((field) => value[field] === undefined) ||
          Number(value.rowCount) > 50 ||
          Number(value.columnCount) > 20)
      )
        return false;
      const top = Number(value.rowStart ?? 1),
        left = Number(value.columnStart ?? 1);
      const bottom = top + Number(value.rowCount ?? 50) - 1,
        right = left + Number(value.columnCount ?? 20) - 1;
      if (narrowed && (bottom > 1_048_576 || right > 16_384)) return false;
      bounds = { top, left, bottom: Math.min(bottom, 1_048_576), right: Math.min(right, 16_384) };
    }
    if (!bounds) return false;
    const target = bounds;
    return matching.some((scope) => {
      if (!scope.cell && !scope.range) return true;
      const original = xlsxRangeBounds(scope.cell || scope.range!);
      return (
        original &&
        target.top <= original.bottom &&
        target.bottom >= original.top &&
        target.left <= original.right &&
        target.right >= original.left
      );
    });
  });
}

/** Authenticate a cropped historical inspection with the original ledger and
 * accepted input. The caller still owns current document access and metadata. */
export async function officeHistorySelectionProof(
  runs: OfficeHistoryLedger,
  authorize: (
    input: Parameters<typeof authorizeSessionOffice>[1]
  ) => ReturnType<typeof authorizeSessionOffice>,
  run: RunHistorySource,
  entry: OfficeHistoryEntry,
  receipt: { result: Record<string, unknown>; invocation: Record<string, unknown> },
  currentScopes: readonly ReviewScope[]
): Promise<() => Promise<void>> {
  const deny = () => new Error('office_history_selected_source_denied');
  if (
    !entry.runId ||
    !entry.callId ||
    !runs.getHistorySource ||
    !runs.readToolEvidence ||
    receipt.invocation.operation !== 'inspect' ||
    !currentScopes.every(reviewScopeValid)
  )
    throw deny();
  const readOrigin = runs.getHistorySource.bind(runs),
    readReceipt = runs.readToolEvidence.bind(runs);
  const origin = await readOrigin(entry.runId);
  const principal = run.input.principal,
    originalPrincipal = origin?.input.principal;
  if (
    !origin ||
    origin.id !== entry.runId ||
    origin.tenantId !== run.tenantId ||
    origin.workspaceId !== run.workspaceId ||
    !run.input.sessionContext ||
    origin.input.sessionContext?.sessionId !== run.input.sessionContext.sessionId ||
    principal?.subject.kind !== 'user' ||
    originalPrincipal?.subject.kind !== 'user' ||
    principal.subject.id !== originalPrincipal.subject.id ||
    originalPrincipal.tenantId !== run.tenantId ||
    originalPrincipal.workspaceId !== run.workspaceId ||
    principal.peerAccess ||
    originalPrincipal.peerAccess ||
    !isDeepStrictEqual(originalPrincipal, origin.binding?.principal) ||
    !origin.binding?.tools.some((tool) => tool.capability === 'session.office') ||
    ((principal.localOwnerAuthentication || originalPrincipal.localOwnerAuthentication) &&
      !sameLocalOwnerExecutionAuthority(
        principal.localOwnerAuthentication,
        originalPrincipal.localOwnerAuthentication
      ))
  )
    throw deny();
  const expectedOrigin = structuredClone(origin);
  const originalReceipt = await readReceipt(origin.id, entry.callId);
  if (
    !originalReceipt ||
    !sessionEvidenceMatchesReceipt({ ...entry, callId: entry.callId }, originalReceipt)
  )
    throw deny();
  const expectedReceipt = structuredClone(originalReceipt);
  const invocation = {
    runId: origin.id,
    principal: {
      subjectKind: 'user' as const,
      subjectId: principal.subject.id,
      tenantId: run.tenantId,
      workspaceId: run.workspaceId
    }
  };
  const scopes = await authorize(invocation);
  const selected = scopes?.filter((scope) => scope.documentId === receipt.result.documentId);
  if (
    !scopes ||
    !scopes.every(reviewScopeValid) ||
    !selected?.length ||
    !inspectionArguments(receipt.invocation, selected) ||
    selected.some(
      (scope) =>
        scope.version !== receipt.result.version ||
        scope.digest !== receipt.result.digest ||
        scope.format !== receipt.result.format ||
        !currentScopes.some((current) => contains(current, scope))
    )
  )
    throw deny();
  const expectedScopes = structuredClone(scopes);
  const verify = async () => {
    if (
      !isDeepStrictEqual(await authorize(invocation), expectedScopes) ||
      !isDeepStrictEqual(await readOrigin(origin.id), expectedOrigin) ||
      !isDeepStrictEqual(await readReceipt(origin.id, entry.callId!), expectedReceipt)
    )
      throw deny();
  };
  await verify();
  return verify;
}
