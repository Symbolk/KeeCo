/** Built-in resource providers register trusted renderers separately from persisted descriptors. */
export interface WorkspaceResourceTab {
  key: string;
  kind: 'resource';
  provider: string;
  resourceId: string;
  title: string;
  version: 1;
}
export interface WorkspaceResourcePolicy {
  id: string;
  validateId: (id: string) => boolean;
  close: (id: string) => Promise<void>;
  rename?: (id: string, title: string) => Promise<void>;
}
const policies = new Map<string, WorkspaceResourcePolicy>();
export function registerWorkspaceResource(policy: WorkspaceResourcePolicy) {
  if (policies.has(policy.id)) throw new Error(`Duplicate workspace provider: ${policy.id}`);
  policies.set(policy.id, policy);
  return () => {
    if (policies.get(policy.id) === policy) policies.delete(policy.id);
  };
}
export function workspaceResourcePolicy(id: string) {
  return policies.get(id);
}
export function resourceTab(
  provider: string,
  resourceId: string,
  title: string
): WorkspaceResourceTab {
  return {
    key: `resource:${provider}:${resourceId}`,
    kind: 'resource',
    provider,
    resourceId,
    title,
    version: 1
  };
}
export function readResourceTab(input: unknown): WorkspaceResourceTab | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const value = input as Record<string, unknown>;
  if (
    value.version !== 1 ||
    typeof value.provider !== 'string' ||
    typeof value.resourceId !== 'string' ||
    typeof value.title !== 'string' ||
    !value.title ||
    value.title.length > 1024
  )
    return;
  if (!workspaceResourcePolicy(value.provider)?.validateId(value.resourceId)) return;
  return resourceTab(value.provider, value.resourceId, value.title);
}
