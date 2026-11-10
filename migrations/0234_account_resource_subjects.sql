-- The account's own subject is stable across membership changes. Historical
-- tenant/user IDs remain resource authorization subjects, not a selected space.
ALTER TABLE identity_accounts ADD COLUMN owner_user_id text
  REFERENCES identity_users(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX identity_accounts_owner_user ON identity_accounts(owner_user_id)
  WHERE owner_user_id IS NOT NULL;

-- One-time compatibility mapping; runtime authorization never infers ownership
-- from a tenant kind, email address or a role name.
UPDATE identity_accounts a SET owner_user_id=(
  SELECT min(m.user_id) FROM identity_account_memberships m
  JOIN identity_tenants t ON t.id=m.tenant_id
  WHERE m.account_id=a.id AND m.status='linked' AND t.kind='personal'
  HAVING count(*)=1
);
UPDATE identity_accounts a SET owner_user_id=(
  SELECT min(m.user_id) FROM identity_account_memberships m
  WHERE m.account_id=a.id AND m.status='linked'
  HAVING count(*)=1
) WHERE a.owner_user_id IS NULL AND a.authentication_mode='legacy';

CREATE FUNCTION account_initial_subject() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE identity_accounts SET owner_user_id=NEW.user_id
    WHERE id=NEW.account_id AND authentication_mode='legacy' AND owner_user_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM identity_account_memberships other
        WHERE other.account_id=NEW.account_id AND other.user_id<>NEW.user_id);
  RETURN NEW;
END $$;
CREATE TRIGGER account_initial_subject AFTER INSERT ON identity_account_memberships
  FOR EACH ROW EXECUTE FUNCTION account_initial_subject();
