import { createContext, useContext, useId, useLayoutEffect, useMemo, useState } from 'react';

export interface ManagementTabIdentity {
  key: string;
  label: string;
}

export interface ManagementDraft extends ManagementTabIdentity {
  saving: boolean;
  /** An editor with an existing route guard still participates in batch/scope decisions. */
  ownsRouteGuard?: boolean;
}

export interface ManagementDraftActions {
  confirm: (operation: 'close' | 'scope', keys?: ReadonlySet<string>) => Promise<boolean>;
  navigate: (action: () => void) => void;
}

export interface ManagementDraftRegistry extends ManagementDraftActions {
  register: (id: string, draft: ManagementDraft) => () => void;
  approved: () => boolean;
  retained: Map<string, { label: string; value: unknown }>;
  forget: (keys: ReadonlySet<string>) => void;
  changed: () => void;
}

export const ManagementDraftContext = createContext<ManagementDraftRegistry | null>(null);
export const ManagementTabContext = createContext<ManagementTabIdentity | null>(null);

export function useManagementDraft(dirty: boolean, saving = false, ownsRouteGuard = false) {
  const registry = useContext(ManagementDraftContext);
  const tab = useContext(ManagementTabContext);
  const id = useId();
  useLayoutEffect(() => {
    if (dirty && registry && tab) return registry.register(id, { ...tab, saving, ownsRouteGuard });
  }, [dirty, saving, ownsRouteGuard, id, registry, tab]);
  return registry;
}

/** For forms without a business-level change set. Reset only on dismissal or successful submission. */
export function useManagementFormDraft(open: boolean, saving: boolean) {
  const [edited, setEdited] = useState(false);
  const registry = useManagementDraft(open && edited, saving);
  useLayoutEffect(() => {
    if (!open) setEdited(false);
  }, [open]);
  return {
    changed: () => setEdited(true),
    saved: (next?: () => void) => {
      setEdited(false);
      if (next && registry) registry.navigate(next);
      else next?.();
    }
  };
}

/** Optional in-memory recovery for a page that can reconstruct its editor from a typed value. */
export function useManagementTabDraft<T>() {
  const registry = useContext(ManagementDraftContext);
  const tab = useContext(ManagementTabContext);
  return useMemo(
    () => ({
      read: () => (tab ? (registry?.retained.get(tab.key)?.value as T | undefined) : undefined),
      write: (value: T | undefined) => {
        if (!registry || !tab) return;
        if (value === undefined) registry.retained.delete(tab.key);
        else registry.retained.set(tab.key, { label: tab.label, value });
        registry.changed();
      }
    }),
    [registry, tab]
  );
}
