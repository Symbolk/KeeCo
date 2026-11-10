import type { QueryClient } from '@tanstack/react-query';
import { useContext } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ManagementScopeContext } from '../auth/ManagementScopeContext';

let activeTenantScope: string | null = null;
let activeTenantScopeGeneration = 0;

export function setActiveTenantScope(tenantId: string | null | undefined): void {
  const normalized = tenantId?.trim();
  activeTenantScopeGeneration += 1;
  activeTenantScope = normalized || null;
}

/**
 * Activate a tenant route and return a release handle. Release is deferred to
 * a microtask so React StrictMode's cleanup/remount cycle can supersede it
 * without briefly clearing the tenant scope or its query cache.
 */
export function beginActiveTenantScope(tenantId: string | null | undefined): {
  changed: boolean;
  release: () => void;
} {
  const normalized = tenantId?.trim() || null;
  const changed = activeTenantScope !== normalized;
  activeTenantScope = normalized;
  activeTenantScopeGeneration += 1;
  const generation = activeTenantScopeGeneration;
  let released = false;
  return {
    changed,
    release: () => {
      if (released) return;
      released = true;
      queueMicrotask(() => {
        if (activeTenantScopeGeneration === generation) {
          activeTenantScope = null;
        }
      });
    }
  };
}

export function getActiveTenantScope(): string | null {
  return activeTenantScope;
}

/**
 * The console may be entered without a URL hint after the operator selects an enterprise.
 * Use its verified scope when present and preserve the unwrapped legacy route.
 */
export function useActiveTenantScope(): string | null {
  const [params] = useSearchParams();
  const management = useContext(ManagementScopeContext);
  return management ? management.tenantId || null : params.get('tid');
}

/**
 * Query-key prefixes that hold tenant-scoped data (rows belonging to a single
 * tenant). When a center operator switches tenants these must be purged so the
 * new tenant's pages don't flash the previous tenant's cached rows during the
 * 30s staleTime window. The `auth`, `self`, `feedback`, `notifications`, `agent`,
 * `gatewayAPIKeys`, `selfModels`, `selfMaas`, `tenants`, and
 * `billing` prefixes are intentionally excluded — they are user/center scoped,
 * not tenant scoped, and clearing them would needlessly refetch /me or the
 * tenant directory.
 */
const TENANT_SCOPED_KEY_PREFIXES = [
  'users',
  'identityGovernance',
  'enterpriseAuth',
  'providers',
  'catalog',
  'tags',
  'quota',
  'audit',
  'usage',
  'agentCenter',
  'tenantSkills',
  'observability',
  'ops',
  'serviceAccounts',
  'grants'
] as const;

/**
 * Purge every tenant-scoped query from the cache. Call when the active tenant
 * changes (TenantLayout) so stale rows from the previous tenant can't bleed
 * into the new tenant's view. The `quota`/`audit`/`usage`/`observability`/`ops`
 * prefixes also cover their `self`/`center` variants, which are safe to drop
 * too — they refetch on next mount.
 */
export function clearTenantScopedCache(qc: QueryClient): void {
  qc.removeQueries({
    predicate: (query) => {
      const key = query.queryKey[0];
      return typeof key === 'string' && TENANT_SCOPED_KEY_PREFIXES.includes(key as never);
    }
  });
}
