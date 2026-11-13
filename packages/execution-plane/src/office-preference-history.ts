import { isDeepStrictEqual } from 'node:util';
import { sameLocalOwnerExecutionAuthority } from '@keeco/contracts';
import type { DocumentActor } from '@keeco/document';
import { parseInvocation } from '@keeco/plugins/builtin/office';
export type OfficeCatalogHistoryReader = (
  actor: DocumentActor,
  operation: string,
  args: Record<string, unknown>
) => Promise<unknown>;
import type { RunHistorySource } from '@keeco/agent-runtime';
import type { OfficeHistoryEntry, OfficeHistoryLedger } from './office-history-selection.js';
import type { authorizeSessionOffice } from './collaboration-office.js';
import { sessionEvidenceMatchesReceipt } from './memory-evidence-lineage.js';
import { isOfficeHistoryTool } from './office-history-tools.js';

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
/** Discovery and preferences are historical facts, never grants to resources.
 * Keep their original owner/ledger proof when a later input starts a new Run. */
export async function officePreferenceHistoryProof(
  run: RunHistorySource,
  entry: OfficeHistoryEntry,
  history: OfficeHistoryLedger | undefined,
  authorize: (
    input: Parameters<typeof authorizeSessionOffice>[1]
  ) => ReturnType<typeof authorizeSessionOffice>,
  catalog?: OfficeCatalogHistoryReader,
  attachmentMetadata?: import('./office-history-context.js').OfficeReceiptAttachmentMetadata
): Promise<(() => Promise<void>) | null> {
  if (!isOfficeHistoryTool(entry.tool)) return null;
  let input: unknown, body: unknown;
  try {
    input = JSON.parse(entry.arguments);
    body = JSON.parse(entry.content);
  } catch {
    return null;
  }
  if (entry.tool !== 'session.office') {
    if (!record(input) || Object.keys(input).some((key) => key !== 'arguments')) return null;
    input = { operation: entry.tool.slice(7), arguments: input.arguments };
  }
  if (
    !record(input) ||
    ![
      'capabilities',
      'getdefaults',
      'listthemes',
      'listtemplates',
      'listbrands',
      'render'
    ].includes(String(input.operation)) ||
    !record(input.arguments) ||
    !record(body) ||
    body.outcome !== 'succeeded' ||
    !record(body.result)
  )
    return null;
  const wrapper = body.result;
  if ('isError' in wrapper && wrapper.isError !== false) return null;
  const value = 'value' in wrapper ? wrapper.value : wrapper;
  const operation = String(input.operation);
  const args = input.arguments;
  try {
    parseInvocation(operation, JSON.stringify(args));
  } catch {
    return null;
  }
  if (!record(value)) return null;
  const preview = operation === 'render';
  if (
    preview &&
    (typeof args.theme !== 'string' ||
      args.documentId !== undefined ||
      !catalog ||
      !attachmentMetadata ||
      value.format !== 'pptx' ||
      value.title !== args.title ||
      !record(value.preview))
  )
    return null;
  if (operation === 'getdefaults') {
    if (
      Object.keys(value).some((k) => !['themeId', 'brandId', 'cordisScope'].includes(k)) ||
      !['themeId', 'brandId'].every((k) => value[k] === null || typeof value[k] === 'string')
    )
      return null;
  } else if (operation !== 'capabilities' && !catalog) return null;
  if (!entry.runId || !entry.callId || !history?.getHistorySource || !history.readToolEvidence)
    throw new Error('office_preference_history_ledger_unavailable');
  const sourceId = entry.runId;
  const callId = entry.callId;
  const readOrigin = history.getHistorySource.bind(history);
  const readReceipt = history.readToolEvidence.bind(history);
  const initialOrigin = await readOrigin(sourceId);
  const initialReceipt = await readReceipt(sourceId, callId);
  const verify = async () => {
    const origin = await readOrigin(sourceId);
    const source = origin?.input.principal;
    const current = run.input.principal;
    if (
      !origin ||
      origin.tenantId !== run.tenantId ||
      origin.workspaceId !== run.workspaceId ||
      !run.input.sessionContext ||
      origin.input.sessionContext?.sessionId !== run.input.sessionContext.sessionId ||
      source?.subject.kind !== 'user' ||
      current?.subject.kind !== 'user' ||
      source.subject.id !== current.subject.id ||
      source.peerAccess ||
      current.peerAccess ||
      !isDeepStrictEqual(source, origin.binding?.principal) ||
      !origin.binding?.tools.some(
        (t) => t.capability === 'session.office' || t.capability === entry.tool
      ) ||
      ((source.localOwnerAuthentication || current.localOwnerAuthentication) &&
        !sameLocalOwnerExecutionAuthority(
          source.localOwnerAuthentication,
          current.localOwnerAuthentication
        )) ||
      !isDeepStrictEqual(origin, initialOrigin)
    )
      throw new Error('office_preference_history_source_denied');
    const receipt = await readReceipt(sourceId, callId);
    if (
      !receipt ||
      !sessionEvidenceMatchesReceipt({ ...entry, callId }, receipt) ||
      !isDeepStrictEqual(receipt, initialReceipt)
    )
      throw new Error('office_preference_history_receipt_changed');
    if (preview) {
      // A built-in theme choice has no document revision. Prove the saved
      // attachment and current catalog read authority instead.
      await catalog!({ tenantId: run.tenantId, userId: current.subject.id }, 'listthemes', {
        format: 'pptx'
      });
      const previewResult = value.preview as Record<string, unknown>;
      const metadata = await attachmentMetadata!(
        { tenantId: run.tenantId, userId: current.subject.id },
        String(previewResult.attachmentId)
      );
      if (
        metadata.id !== previewResult.attachmentId ||
        metadata.mediaType !== previewResult.mediaType ||
        metadata.sizeBytes !== previewResult.sizeBytes ||
        metadata.digest !== `sha256:${String(previewResult.digest).replace(/^sha256:/, '')}`
      )
        throw new Error('office_history_attachment_changed');
    } else if (operation !== 'getdefaults' && operation !== 'capabilities') {
      const currentCatalog = await catalog!(
        { tenantId: run.tenantId, userId: current.subject.id },
        operation,
        args
      );
      if (!record(currentCatalog)) throw new Error('office_catalog_history_unavailable');
      const key = operation === 'listbrands' ? 'brands' : 'templates';
      const rows = value[key],
        live = currentCatalog[key];
      if (
        Object.keys(value).some((k) => k !== key && k !== 'cordisScope') ||
        !Array.isArray(rows) ||
        !Array.isArray(live) ||
        rows.some((row) => !live.some((candidate) => isDeepStrictEqual(row, candidate)))
      )
        throw new Error('office_catalog_history_source_changed');
    }
    // capabilities contains built-in schemas, not document or catalog resources.
    // Authenticate the original successful receipt and both Session authorities;
    // comparing it with today's schema would strand chats after an Office upgrade.
    for (const candidate of [origin, run]) {
      const scopes = await authorize({
        runId: candidate.id,
        principal: {
          subjectKind: 'user',
          subjectId: current.subject.id,
          tenantId: run.tenantId,
          workspaceId: run.workspaceId
        }
      });
      if (!scopes || scopes.length) throw new Error('office_preference_history_source_denied');
    }
  };
  await verify();
  return verify;
}
