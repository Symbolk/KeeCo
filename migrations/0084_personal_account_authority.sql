-- Remember independent enrollment even after its personal space is purged.
-- An enterprise-managed credential must never re-enroll over surviving team
-- memberships merely because the personal user row has been removed.
ALTER TABLE identity_accounts ADD COLUMN personal_enrolled_at timestamptz;
UPDATE identity_accounts a SET personal_enrolled_at=a.created_at
WHERE EXISTS (
  SELECT 1 FROM identity_account_memberships m
  JOIN identity_tenants t ON t.id=m.tenant_id AND t.kind='personal'
  WHERE m.account_id=a.id
);

CREATE FUNCTION mark_personal_account_enrollment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM identity_tenants WHERE id=NEW.tenant_id AND kind='personal') THEN
    UPDATE identity_accounts SET personal_enrolled_at=COALESCE(personal_enrolled_at,now())
    WHERE id=NEW.account_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER mark_personal_account_enrollment
  AFTER INSERT OR UPDATE OF account_id,tenant_id ON identity_account_memberships
  FOR EACH ROW EXECUTE FUNCTION mark_personal_account_enrollment();
