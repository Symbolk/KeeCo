import type { AppStoreInstallations } from '@keeco/app-store';
import type { ApplicationInstallationPredicates } from '@keeco/execution-plane';
import { SqliteRunToolApprovalPort } from '@keeco/plugin-platform';
import { expect } from 'vitest';
import {
  findNativeMeetingApplication,
  findNativeProjectsApplication,
  findNativeSessionsApplication
} from '@keeco/plugins/composition';
import type { PersonalLocalRuntime } from '../../apps/api/src/local-entry.js';

/** Grant the exact requested operations using the authenticated owner's current settings. */
export async function grantLocalApplicationPermissions(
  host: PersonalLocalRuntime,
  headers: Record<string, string>,
  ownerId: string,
  domain: 'meeting' | 'projects' | 'sessions' | 'documents' | 'files',
  operations: readonly string[],
  enabled = true
) {
  const find = {
    meeting: findNativeMeetingApplication,
    projects: findNativeProjectsApplication,
    sessions: findNativeSessionsApplication,
    documents: undefined,
    files: undefined
  }[domain];
  const owner = { kind: 'local-owner' as const, id: ownerId };
  const itemId =
    domain === 'files' || domain === 'documents'
      ? (await host.runtime.context.appStore.applications.catalog.list(owner)).find(
          (row) => row.key === `keeco.${domain}`
        )?.id
      : (await find!(host.runtime.context.appStore.catalog, owner))?.item.id;
  expect(itemId).toBeTruthy();
  const path = `/api/v1/applications/${itemId}/permissions`;
  const response = await host.app.inject({ headers, url: path });
  expect(response.statusCode, response.body).toBe(200);
  const available = response.json().capabilities as {
    id: string;
    settingsRevision: number;
    definitionDigest: string;
  }[];
  const items = operations.map((capability) => {
    const permission = available.find((p) => p.id === capability);
    expect(permission, capability).toBeDefined();
    return {
      capability,
      revision: permission!.settingsRevision,
      definitionDigest: permission!.definitionDigest
    };
  });
  const granted = await host.app.inject({
    headers,
    method: 'POST',
    url: path + '/batch',
    payload: { enabled, items }
  });
  expect(granted.statusCode, granted.body).toBe(200);
}

/** Approve only a pending call on this isolated run, using its frozen request digest. */
export async function approveLocalToolCall(
  host: PersonalLocalRuntime,
  headers: Record<string, string>,
  runId: string,
  ...toolNames: string[]
) {
  const port = new SqliteRunToolApprovalPort(host.runtime.context.sqliteDatabase);
  for (const pending of await port.listApprovals(runId)) {
    if (pending.status !== 'pending') continue;
    expect(toolNames).toContain(pending.toolName);
    const response = await host.app.inject({
      headers,
      method: 'POST',
      url: `/api/v1/runs/${runId}/approvals/${pending.callId}`,
      payload: { requestDigest: pending.argumentsDigest, decision: 'approved' }
    });
    expect(response.statusCode, response.body).toBe(200);
  }
}

/** Bind declarations to the fixture's actual installation owner, without table knowledge. */
export function installationPredicates(
  storage: AppStoreInstallations
): ApplicationInstallationPredicates {
  return async (_capability, scope) => {
    const owner = { kind: 'local-owner' as const, id: scope.ownerId };
    const record = await storage.get(owner, scope.installationId);
    if (
      !record?.target ||
      record.controlRevision !== scope.controlRevision ||
      !storage.useCommitGuards
    )
      throw new Error('application_installation_stale');
    return storage.useCommitGuards(
      record,
      {
        owner,
        target: record.target,
        supported: [{ itemId: record.itemId, versionId: scope.versionId }]
      },
      scope.revisionId
    );
  };
}
