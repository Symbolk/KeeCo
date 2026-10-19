-- Additive, explicitly enrolled enterprise access policies. No account rewrites.
CREATE TABLE identity_enterprise_access_policies (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  tenant_id text NOT NULL UNIQUE REFERENCES identity_tenants(id),
  status text NOT NULL CHECK (status IN ('draft','verified','enabled','disabled')),
  model_ids jsonb NOT NULL DEFAULT '[]',
  clients jsonb NOT NULL DEFAULT '["web","desktop"]',
  member_ids jsonb NOT NULL DEFAULT '[]',
  all_members boolean NOT NULL DEFAULT false,
  lifetime_hours integer NOT NULL CHECK (lifetime_hours BETWEEN 1 AND 720),
  revision integer NOT NULL DEFAULT 1,
  epoch integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE identity_enterprise_model_consents (
  id text PRIMARY KEY CHECK (keeco_is_uuid_v7(id)),
  policy_id text NOT NULL REFERENCES identity_enterprise_access_policies(id),
  account_id text NOT NULL REFERENCES identity_accounts(id),
  client_kind text NOT NULL CHECK (client_kind IN ('web','desktop')),
  client_id text NOT NULL CHECK (keeco_is_uuid_v7(client_id)),
  model_id text NOT NULL,
  epoch integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE UNIQUE INDEX identity_enterprise_model_consent_active
  ON identity_enterprise_model_consents(policy_id,account_id,client_kind,client_id,model_id)
  WHERE revoked_at IS NULL;
CREATE INDEX identity_enterprise_model_consent_owner ON identity_enterprise_model_consents(account_id,client_id);

-- Durable revocation on leaving/suspension; a later rejoin/reactivation never
-- resurrects previous consent. Applies only to new enrolled-policy grants.
CREATE FUNCTION revoke_enterprise_consents_on_member_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'identity_account_memberships' THEN
    UPDATE identity_enterprise_model_consents g SET revoked_at=COALESCE(g.revoked_at,now())
      FROM identity_enterprise_access_policies p
      WHERE g.policy_id=p.id AND p.tenant_id=OLD.tenant_id AND g.account_id=OLD.account_id;
  ELSE
    UPDATE identity_enterprise_model_consents g SET revoked_at=COALESCE(g.revoked_at,now())
      FROM identity_enterprise_access_policies p,identity_account_memberships m
      WHERE g.policy_id=p.id AND p.tenant_id=OLD.tenant_id AND m.user_id=OLD.id AND g.account_id=m.account_id;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER revoke_enterprise_consents_membership
  AFTER UPDATE OF status ON identity_account_memberships
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status='left')
  EXECUTE FUNCTION revoke_enterprise_consents_on_member_change();
CREATE TRIGGER revoke_enterprise_consents_user
  AFTER UPDATE OF status ON identity_users
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status<>'active')
  EXECUTE FUNCTION revoke_enterprise_consents_on_member_change();
CREATE TRIGGER revoke_enterprise_consents_membership_delete
  BEFORE DELETE ON identity_account_memberships
  FOR EACH ROW EXECUTE FUNCTION revoke_enterprise_consents_on_member_change();

CREATE FUNCTION revoke_enterprise_consents_on_access_stop() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'identity_login_devices' THEN
    UPDATE identity_enterprise_model_consents SET revoked_at=COALESCE(revoked_at,now())
      WHERE client_kind='desktop' AND client_id=OLD.id;
  ELSE
    UPDATE identity_enterprise_model_consents g SET revoked_at=COALESCE(g.revoked_at,now())
      FROM identity_enterprise_access_policies p WHERE g.policy_id=p.id AND p.tenant_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER revoke_enterprise_consents_device
  AFTER UPDATE OF blocked_at ON identity_login_devices
  FOR EACH ROW WHEN (OLD.blocked_at IS NULL AND NEW.blocked_at IS NOT NULL)
  EXECUTE FUNCTION revoke_enterprise_consents_on_access_stop();
CREATE TRIGGER revoke_enterprise_consents_tenant
  AFTER UPDATE OF status ON identity_tenants
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status<>'active')
  EXECUTE FUNCTION revoke_enterprise_consents_on_access_stop();
