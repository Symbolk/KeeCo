import {
  SqliteApplicationPermissionDeclarations,
  type CapabilityPermissions
} from '@keeco/execution-plane/harness-portable';
import type { SqliteDriverPort } from '@keeco/storage/driver';
import type { RunStore } from '@keeco/agent-runtime/portable';
type ScopeResolver = Parameters<typeof SqliteApplicationPermissionDeclarations.open>[2];
type Policy = {
  ownerId: string;
  itemId: string;
  domain: 'computer' | 'todos' | 'directory' | 'agenda' | 'notifications';
};
/** One application declaration authority; domain hosts contribute actual admitted scopes. */
export async function openTrustedApplicationRegistry(
  driver: SqliteDriverPort,
  runs: Pick<RunStore, 'getRun' | 'revalidateSessionRun'>,
  permissions: Pick<CapabilityPermissions, 'attachApplications'>
) {
  const policies: Policy[] = [],
    resolvers = new Map<string, ScopeResolver>();
  const declarations = await SqliteApplicationPermissionDeclarations.open(
    driver,
    runs,
    (run, capability, retained) =>
      resolvers.get(capability.split('.')[0]!)?.(run, capability, retained) ??
      Promise.resolve(null),
    policies
  );
  permissions.attachApplications(declarations);
  return {
    declarations,
    register(domain: Policy['domain'], resolver: ScopeResolver, policy: () => Policy[]) {
      if (resolvers.has(domain)) throw new Error('application_domain_already_registered');
      resolvers.set(domain, async (...args) => {
        const result = await resolver(...args);
        refresh();
        return result;
      });
      function refresh() {
        for (const item of policy())
          if (
            !policies.some(
              (p) =>
                p.domain === item.domain && p.ownerId === item.ownerId && p.itemId === item.itemId
            )
          )
            policies.push(item);
      }
      return refresh;
    }
  };
}
export type TrustedApplicationRegistry = Awaited<ReturnType<typeof openTrustedApplicationRegistry>>;
