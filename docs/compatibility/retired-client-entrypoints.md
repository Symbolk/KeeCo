# Retired client entry points

The unreachable `ProfileAccountClaim` component has been removed. Client ownership is assigned by the trusted local host; it is not established by a profile page or a placeholder account.

The existing account-claim capability and material APIs remain recorded as backend compatibility surfaces. Removing the UI does not migrate historical identities, delete claim records, change identifiers or remove recovery capabilities. Their existing authentication and authorization boundaries remain in force. Historical migration and recovery require separate acceptance.

The unused `WorkflowInstallationActions` component and `useCatalogBrowseState` hook were also removed. Current store, installation and execution services remain authoritative; no installation records or bound executions were deleted.
