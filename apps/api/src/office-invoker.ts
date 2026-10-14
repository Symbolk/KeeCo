import { documentDigest } from '@keeco/document';
import { OfficeServiceError, isMutation, type OfficeErrorCode } from '@keeco/office';
import {
  isOfficeOperation,
  OFFICE_DEPLOYMENT_INSTALLATION,
  type OfficeInvocationPort
} from '@keeco/execution-plane';
import { PluginToolFailure, type PluginToolInvoker } from './plugin-tools.js';
export {
  createOfficePluginExecutor,
  createOfficePluginExecutorForHost,
  firstPartyOfficeAuthorizer,
  officeAttachmentsFromDocumentHost,
  officePluginGrantVerifier,
  isOfficeOperation,
  OFFICE_PLUGIN_KEY,
  OFFICE_DEPLOYMENT_INSTALLATION
} from '@keeco/execution-plane';
export type {
  OfficeExecutorOptions,
  OfficeExecutorRuntime,
  OfficeExecutorBinding,
  OfficeInvocationPort
} from '@keeco/execution-plane';

/**
 * Frontend `invokeOffice` installation id (src/client/shared/api/office.ts) —
 * the same deployment identity the first-party authorizer pins (B03/V86).
 */
export const OFFICE_HTTP_INSTALLATION = OFFICE_DEPLOYMENT_INSTALLATION;

export interface OfficeDocumentRevisionNotice {
  tenantId: string;
  ownerUserId: string;
  documentId: string;
  version: number;
}

const OFFICE_HTTP_ERROR_STATUS: Record<OfficeErrorCode, number> = {
  invalid_request: 400,
  not_found: 404,
  version_conflict: 409,
  idempotency_conflict: 409,
  review_scope_denied: 403,
  unsupported_feature: 400,
  document_invalid: 400,
  target_missing: 400,
  permission_denied: 403,
  compute_unavailable: 503,
  unavailable: 503
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Legacy frontend envelope (`OfficeDocument`): identity fields at the root,
 * inspect/render extras under `result` (capabilities reads `view.result`).
 */
export function officeHttpEnvelope(payload: unknown): Record<string, unknown> {
  if (!isPlainRecord(payload)) throw new Error('office: service returned a non-object result');
  const { documentId, version, digest, format, sourceName, metadata, proposals, ...rest } = payload;
  const inspect = isPlainRecord(metadata) ? metadata : undefined;
  const result = {
    ...(inspect ?? {}),
    ...rest,
    ...(inspect ? { inspect } : {})
  };
  return {
    ...(typeof documentId === 'string' ? { documentId } : {}),
    ...(typeof version === 'number' ? { version } : {}),
    ...(typeof digest === 'string' ? { digest } : {}),
    ...(typeof format === 'string' ? { format } : {}),
    ...(typeof rest['snapshotId'] === 'string' ? { snapshotId: rest['snapshotId'] } : {}),
    ...(typeof rest['operationId'] === 'string' ? { operationId: rest['operationId'] } : {}),
    ...(isPlainRecord(rest['operation']) ? { operation: rest['operation'] } : {}),
    ...(rest['snapshot'] === true ? { snapshot: true } : {}),
    ...(typeof rest['savedDigest'] === 'string' ? { savedDigest: rest['savedDigest'] } : {}),
    ...(typeof rest['draftSequence'] === 'number' ? { draftSequence: rest['draftSequence'] } : {}),
    ...(typeof rest['expiresAt'] === 'string' ? { expiresAt: rest['expiresAt'] } : {}),
    ...(typeof rest['attachmentId'] === 'string' ? { attachmentId: rest['attachmentId'] } : {}),
    ...(typeof rest['name'] === 'string'
      ? { name: rest['name'] }
      : typeof sourceName === 'string'
        ? { name: sourceName }
        : {}),
    ...(Array.isArray(proposals) ? { proposals } : {}),
    result
  };
}

function officeHttpFailure(error: unknown): never {
  if (error instanceof PluginToolFailure) throw error;
  if (error instanceof OfficeServiceError) {
    throw new PluginToolFailure(OFFICE_HTTP_ERROR_STATUS[error.code], error.code, error);
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'OfficeServiceError' &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    const code = (error as { code: string }).code as OfficeErrorCode;
    const status = OFFICE_HTTP_ERROR_STATUS[code] ?? 503;
    throw new PluginToolFailure(status, code, error instanceof Error ? error : undefined);
  }
  throw new PluginToolFailure(
    503,
    'plugin_tool_unavailable',
    error instanceof Error ? error : undefined
  );
}

/**
 * Frontend plugin-tool invoker. The editor is a human caller (`source:'human'`),
 * so confirm/reject are allowed. Unknown installations stay 404 — this port
 * does not invent results for other plugins.
 */
export function createOfficePluginToolInvoker(
  service: OfficeInvocationPort,
  onDocumentRevision?: (revision: OfficeDocumentRevisionNotice) => Promise<void>,
  onProjectionFailure?: () => void
): PluginToolInvoker {
  return {
    async invokePluginTool(invocation) {
      if (invocation.installationId !== OFFICE_HTTP_INSTALLATION) {
        throw new PluginToolFailure(404, 'plugin_tool_not_found');
      }
      if (!isOfficeOperation(invocation.toolName)) {
        throw new PluginToolFailure(404, 'plugin_tool_not_found');
      }
      const mutation = isMutation(invocation.toolName);
      const key = mutation ? invocation.idempotencyKey : '';
      const callId =
        invocation.idempotencyKey !== ''
          ? invocation.idempotencyKey
          : `office-http-${documentDigest(Buffer.from(`${invocation.actorUserId}\u0000${invocation.toolName}`)).slice(0, 24)}`;
      try {
        const payload = await service.invokeWithContext(
          {
            actor: { tenantId: invocation.tenantId, userId: invocation.actorUserId },
            installationId: invocation.installationId,
            callId,
            turnId: callId,
            source: 'human'
          },
          invocation.toolName,
          JSON.stringify(invocation.input),
          key
        );
        if (
          mutation &&
          !['snapshot', 'propose', 'reject', 'export'].includes(invocation.toolName) &&
          onDocumentRevision &&
          isPlainRecord(payload) &&
          payload['noChange'] !== true &&
          typeof payload['documentId'] === 'string' &&
          typeof payload['version'] === 'number' &&
          Number.isSafeInteger(payload['version']) &&
          payload['version'] > 0
        ) {
          try {
            await onDocumentRevision({
              tenantId: invocation.tenantId,
              ownerUserId: invocation.actorUserId,
              documentId: payload['documentId'],
              version: payload['version']
            });
          } catch {
            // The Document commit already succeeded. Preserve that response;
            // durable projection/read repair will retry catalog convergence.
            onProjectionFailure?.();
          }
        }
        return officeHttpEnvelope(payload);
      } catch (error) {
        officeHttpFailure(error);
      }
    }
  };
}
