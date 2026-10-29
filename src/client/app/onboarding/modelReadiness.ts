import { apiCommand } from '@keeco/shared/api/client';
import type { UserDefaultModel } from '../../shared/hooks/useUserDefaultModel';

export interface ModelReadiness extends UserDefaultModel {
  status: 'empty' | 'available' | 'unavailable';
  checkedModelId?: string;
}

/** Server resolves identity, grants and credentials; no provider request leaves the UI. */
export function checkModelReadiness(modelId?: string): Promise<ModelReadiness> {
  return apiCommand<ModelReadiness>('/api/v1/models/check', modelId ? { modelId } : {});
}

export const startupModelKey = (accountId: string) => ['modelSetup', accountId, 'startup'] as const;

// Dismissal lasts only until this application is restarted, scoped to the account.
const dismissedAccounts = new Set<string>();
export const dismissStartupSetup = (accountId: string) => {
  dismissedAccounts.add(accountId);
};
export const startupSetupDismissed = (accountId: string) => dismissedAccounts.has(accountId);
