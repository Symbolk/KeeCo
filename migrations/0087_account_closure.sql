ALTER TABLE personal_space_deletions ADD COLUMN target_account_id text REFERENCES identity_accounts(id);
CREATE INDEX personal_space_deletions_account ON personal_space_deletions(target_account_id);

-- Only persistent identity evidence can link old receipts. Multiple proven
-- candidates remain unresolved; matching email is deliberately not evidence.
WITH evidence AS (
  SELECT d.id,m.account_id FROM personal_space_deletions d
  JOIN identity_account_memberships m ON m.tenant_id=d.target_tenant_id
  UNION
  SELECT d.id,a.resource_id FROM personal_space_deletions d
  JOIN identity_audit_log p ON p.action='personal_space.purged' AND p.tenant_id=''
    AND p.resource_id=d.target_tenant_id
  JOIN identity_audit_log a ON a.action='account.credentials.activate' AND a.tenant_id=''
    AND a.actor_user_id=p.actor_user_id AND a.created_at<=p.created_at
  JOIN identity_accounts account ON account.id=a.resource_id
), proven AS (
  SELECT id,min(account_id) AS account_id FROM evidence GROUP BY id
  HAVING count(DISTINCT account_id)=1
)
UPDATE personal_space_deletions d SET target_account_id=p.account_id FROM proven p WHERE p.id=d.id;

CREATE TABLE identity_account_closures (
  id text PRIMARY KEY,
  account_id text NOT NULL UNIQUE REFERENCES identity_accounts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE identity_account_closure_deletions (
  closure_id text NOT NULL REFERENCES identity_account_closures(id),
  deletion_id text NOT NULL REFERENCES personal_space_deletions(id),
  PRIMARY KEY (closure_id,deletion_id)
);
