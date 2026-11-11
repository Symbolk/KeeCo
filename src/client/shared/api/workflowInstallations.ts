import { apiRequest, apiCommand } from './client';
import { ApiError } from './errors';
import type { WorkflowSpec } from '@keeco/contracts/graph-definition';

export type WorkflowInstallation = (
  { ownerId: string; accountId?: never } | { accountId: string; ownerId?: never }
) & {
  id: string;
  tenantId: string;
  workflowId: string;
  releaseId: string;
  runtimeRevisionId: string;
  runtimeRevisionDigest: string;
  status: 'installed' | 'removed';
  version: number;
  createdAt: string;
  updatedAt: string;
};
const path = '/api/self/v1/workflow-installations';
function read(value: unknown): WorkflowInstallation {
  const row = value as Partial<WorkflowInstallation> | null;
  if (
    !row ||
    !(
      (typeof row.ownerId === 'string' && !!row.ownerId && row.accountId === undefined) ||
      (typeof row.accountId === 'string' && !!row.accountId && row.ownerId === undefined)
    ) ||
    ![
      'id',
      'tenantId',
      'workflowId',
      'releaseId',
      'runtimeRevisionId',
      'runtimeRevisionDigest',
      'createdAt',
      'updatedAt'
    ].every((key) => typeof (row as Record<string, unknown>)[key] === 'string') ||
    !Number.isSafeInteger(row.version) ||
    (row.version ?? 0) < 1 ||
    !['installed', 'removed'].includes(row.status ?? '')
  )
    throw new ApiError(502, '工作流安装响应无效，请刷新后重试', value);
  return row as WorkflowInstallation;
}
export const workflowInstallationApi = {
  async runContract(row: WorkflowInstallation) {
    const result = await apiCommand<{ installation: unknown; spec: WorkflowSpec }>(
      `${path}/${encodeURIComponent(row.id)}/run-contract`,
      { expectedVersion: row.version }
    );
    const installation = read(result.installation);
    if (
      installation.id !== row.id ||
      installation.accountId !== row.accountId ||
      installation.ownerId !== row.ownerId ||
      installation.version !== row.version ||
      installation.runtimeRevisionId !== row.runtimeRevisionId ||
      installation.runtimeRevisionDigest !== row.runtimeRevisionDigest ||
      installation.releaseId !== row.releaseId
    )
      throw new ApiError(409, '安装版本已变化，请刷新后重试');
    return { installation, spec: result.spec };
  },
  async list(signal?: AbortSignal): Promise<WorkflowInstallation[]> {
    const records = new Map<string, WorkflowInstallation>();
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      // Account-scoped self reads use the existing implicit-GET contract;
      // a management page's selected tenant is not this account's identity.
      const response = await apiRequest<{ data: unknown[]; nextCursor: unknown }>(path, {
        recoverRead: true,
        query: { includeRemoved: 'true', cursor },
        signal
      });
      if (!Array.isArray(response.data))
        throw new ApiError(502, '工作流安装列表无效，请刷新后重试', response);
      for (const value of response.data) {
        const row = read(value);
        records.set(row.id, row);
      }
      const next = response.nextCursor;
      if (next !== null && (typeof next !== 'string' || !next || seen.has(next)))
        throw new ApiError(502, '工作流安装分页无效，请刷新后重试', response);
      cursor = typeof next === 'string' ? next : undefined;
      if (cursor) seen.add(cursor);
    } while (cursor);
    return [...records.values()];
  },
  async install(workflowId: string, releaseId: string) {
    return read(await apiCommand(path, { workflowId, releaseId }));
  },
  async update(row: WorkflowInstallation, releaseId: string) {
    return read(
      await apiCommand(`${path}/${encodeURIComponent(row.id)}/update`, {
        expectedVersion: row.version,
        releaseId
      })
    );
  },
  async remove(row: WorkflowInstallation) {
    return read(
      await apiCommand(`${path}/${encodeURIComponent(row.id)}/remove`, {
        expectedVersion: row.version
      })
    );
  }
};
