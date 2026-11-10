-- Preserve tenant user IDs, authorship and roles. Matching email is never
-- evidence that two existing identities belong to one account.
CREATE TABLE identity_accounts (
  id text PRIMARY KEY,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE identity_users ADD CONSTRAINT identity_users_account_scope UNIQUE (id, tenant_id);
CREATE TABLE identity_account_memberships (
  user_id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES identity_accounts(id),
  tenant_id text NOT NULL,
  status text NOT NULL DEFAULT 'linked' CHECK (status IN ('linked', 'left')),
  linked_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  FOREIGN KEY (user_id, tenant_id) REFERENCES identity_users(id, tenant_id)
    ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CHECK ((status = 'left') = (left_at IS NOT NULL))
);
CREATE UNIQUE INDEX identity_account_memberships_active_tenant
  ON identity_account_memberships(account_id, tenant_id) WHERE status = 'linked';
CREATE INDEX identity_account_memberships_account ON identity_account_memberships(account_id);

INSERT INTO identity_accounts(id, created_at)
  SELECT 'acct:' || id, created_at FROM identity_users;
INSERT INTO identity_account_memberships(user_id, account_id, tenant_id, linked_at)
  SELECT id, 'acct:' || id, tenant_id, created_at FROM identity_users;

-- Cover every identity creation path, including directory imports. A verified
-- invitation can preinsert its new membership in the same transaction; the
-- deferred composite FK checks the freshly created user and tenant together.
CREATE FUNCTION provision_identity_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity_account_memberships WHERE user_id = NEW.id) THEN
    INSERT INTO identity_accounts(id) VALUES ('acct:' || NEW.id);
    INSERT INTO identity_account_memberships(user_id, account_id, tenant_id)
      VALUES (NEW.id, 'acct:' || NEW.id, NEW.tenant_id);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER provision_identity_account AFTER INSERT ON identity_users
  FOR EACH ROW EXECUTE FUNCTION provision_identity_account();
CREATE TRIGGER reject_purged_tenant_write
  BEFORE INSERT OR UPDATE ON identity_account_memberships
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
