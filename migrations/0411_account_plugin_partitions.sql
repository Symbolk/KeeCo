-- Accounts whose original owner belongs to an organization need a private
-- standard-plugin partition independent of that organization's installations.
CREATE TABLE plugin_account_partitions (
  account_id text PRIMARY KEY REFERENCES identity_accounts(id) ON DELETE CASCADE,
  partition_id uuid NOT NULL UNIQUE
);
