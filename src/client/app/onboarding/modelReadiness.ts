export {
  checkModelReadiness,
  modelCheckFailure,
  type ModelReadiness
} from '../../shared/modelReadiness';

export const startupModelKey = (accountId: string) => ['modelSetup', accountId, 'startup'] as const;

// Dismissal lasts only until this application is restarted, scoped to the account.
const dismissedAccounts = new Set<string>();
export const dismissStartupSetup = (accountId: string) => {
  dismissedAccounts.add(accountId);
};
export const startupSetupDismissed = (accountId: string) => dismissedAccounts.has(accountId);
