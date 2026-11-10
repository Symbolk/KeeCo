-- Account-owned preference; old rows/retirement archives remain migration evidence.
CREATE TABLE account_model_preferences (
  account_id text PRIMARY KEY REFERENCES identity_accounts(id) ON DELETE CASCADE,
  default_model_id text NOT NULL,
  default_model_name text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  migration_source text
);
-- Only the account's verified owner can seed a default. Never merge defaults
-- from different enterprise memberships by email, name or most-recent timestamp.
INSERT INTO account_model_preferences(account_id,default_model_id,default_model_name,updated_at,migration_source)
SELECT a.id,p.default_model_id,p.default_model_name,p.updated_at,'model_preferences:personal'
FROM identity_accounts a
JOIN identity_account_memberships m ON m.account_id=a.id AND m.user_id=a.owner_user_id AND m.status='linked'
JOIN model_preferences p ON p.tenant_id=m.tenant_id AND p.user_id=m.user_id AND p.model_scope='personal'
ON CONFLICT DO NOTHING;
-- Recover server-owned settings lost when the old product table was retired.
-- Existing runtime preferences win; all other values remain in the archive.
INSERT INTO account_model_preferences(account_id,default_model_id,updated_at,migration_source)
SELECT DISTINCT ON (a.id) a.id,r.record->>'model_preference',r.archived_at,'retired_product_records:collaboration_defaults'
FROM retired_product_records r
JOIN identity_account_memberships m ON m.tenant_id=r.tenant_id AND m.user_id=r.record->>'user_id' AND m.status='linked'
JOIN identity_accounts a ON a.id=m.account_id AND a.owner_user_id=m.user_id
WHERE r.source_table='collaboration_defaults' AND COALESCE(r.record->>'model_preference','') NOT IN ('','auto')
ORDER BY a.id,r.archived_at DESC,r.id DESC
ON CONFLICT DO NOTHING;
-- Legacy tenant-scoped preferences are recovery candidates only for the owner.
INSERT INTO account_model_preferences(account_id,default_model_id,default_model_name,updated_at,migration_source)
SELECT a.id,p.default_model_id,p.default_model_name,p.updated_at,'model_preferences:tenant'
FROM identity_accounts a
JOIN identity_account_memberships m ON m.account_id=a.id AND m.user_id=a.owner_user_id AND m.status='linked'
JOIN model_preferences p ON p.tenant_id=m.tenant_id AND p.user_id=m.user_id AND p.model_scope='tenant'
ON CONFLICT DO NOTHING;
