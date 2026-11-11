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
