-- Additive attribution only: do not rewrite historical limits, usage or holds.
CREATE TABLE billing_account_subjects (
  user_id text PRIMARY KEY REFERENCES identity_users(id),
  tenant_id text NOT NULL REFERENCES identity_tenants(id),
  account_id text NOT NULL REFERENCES identity_accounts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_account_subjects_account ON billing_account_subjects(tenant_id,account_id);
INSERT INTO billing_account_subjects(user_id,tenant_id,account_id)
SELECT m.user_id,m.tenant_id,m.account_id FROM identity_account_memberships m
JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id
JOIN identity_tenants t ON t.id=m.tenant_id;

-- Capture attribution when the trusted identity owner establishes a link.
-- Later reassignment is deliberately not propagated into historical billing.
CREATE FUNCTION capture_billing_account_subject() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO billing_account_subjects(user_id,tenant_id,account_id)
  SELECT NEW.user_id,NEW.tenant_id,NEW.account_id FROM identity_users u
  JOIN identity_tenants t ON t.id=u.tenant_id
  WHERE u.id=NEW.user_id AND u.tenant_id=NEW.tenant_id
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER billing_account_subject_link AFTER INSERT ON identity_account_memberships
FOR EACH ROW EXECUTE FUNCTION capture_billing_account_subject();

-- Identity registration may establish the membership first under a deferred FK.
-- Capture that trusted link once its user projection arrives; never create accounts.
CREATE FUNCTION capture_billing_user_subject() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO billing_account_subjects(user_id,tenant_id,account_id)
  SELECT NEW.id,NEW.tenant_id,m.account_id FROM identity_account_memberships m
  JOIN identity_tenants t ON t.id=m.tenant_id
  WHERE m.user_id=NEW.id AND m.tenant_id=NEW.tenant_id
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER billing_account_user_link AFTER INSERT ON identity_users
FOR EACH ROW EXECUTE FUNCTION capture_billing_user_subject();

ALTER TABLE monthly_quota_policies DROP CONSTRAINT monthly_quota_policies_subject_type_check;
ALTER TABLE monthly_quota_policies ADD CHECK (subject_type IN ('tenant','team','user','account'));
ALTER TABLE monthly_quotas DROP CONSTRAINT monthly_quotas_subject_type_check;
ALTER TABLE monthly_quotas ADD CHECK (subject_type IN ('tenant','team','user','historical_user','account'));

ALTER TABLE monthly_quota_reservations
  ADD COLUMN account_id text REFERENCES identity_accounts(id),
  ADD COLUMN funding_kind text CHECK (funding_kind IN ('enterprise','account')),
  ADD COLUMN funding_owner_id text;
UPDATE monthly_quota_reservations r SET account_id=s.account_id,
  funding_kind=CASE WHEN t.kind='personal' THEN 'account' ELSE 'enterprise' END,
  funding_owner_id=CASE WHEN t.kind='personal' THEN s.account_id ELSE r.tenant_id END
FROM billing_account_subjects s,identity_tenants t
WHERE s.user_id=r.user_id AND s.tenant_id=r.tenant_id AND t.id=r.tenant_id;

-- Old workers must not admit member-only charges after account charging starts.
-- Existing unattributed reservations may still settle; gate INSERT, not UPDATE.
CREATE FUNCTION require_account_charge_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.account_id IS NULL OR NEW.funding_kind IS NULL OR NEW.funding_owner_id IS NULL OR
     NOT EXISTS (SELECT 1 FROM billing_account_subjects s JOIN identity_tenants t ON t.id=s.tenant_id
       WHERE s.user_id=NEW.user_id AND s.tenant_id=NEW.tenant_id AND s.account_id=NEW.account_id
       AND NEW.funding_kind=CASE WHEN t.kind='personal' THEN 'account' ELSE 'enterprise' END
       AND NEW.funding_owner_id=CASE WHEN t.kind='personal' THEN s.account_id ELSE s.tenant_id END)
  THEN RAISE EXCEPTION 'billing_account_binding_required' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER require_account_charge_binding BEFORE INSERT ON monthly_quota_reservations
FOR EACH ROW EXECUTE FUNCTION require_account_charge_binding();

ALTER TABLE usage_events
  ADD COLUMN account_id text REFERENCES identity_accounts(id),
  ADD COLUMN funding_kind text CHECK (funding_kind IN ('enterprise','account')),
  ADD COLUMN funding_owner_id text,
  ADD COLUMN billing_mode text NOT NULL DEFAULT 'legacy'
    CHECK (billing_mode IN ('legacy','platform','provider-direct'));
UPDATE usage_events e SET account_id=s.account_id
FROM billing_account_subjects s WHERE s.user_id=e.subject_user_id AND s.tenant_id=e.tenant_id;
UPDATE usage_events e SET account_id=r.account_id,funding_kind=r.funding_kind,
  funding_owner_id=r.funding_owner_id,billing_mode='platform'
FROM monthly_quota_reservations r
WHERE r.tenant_id=e.tenant_id AND r.request_id=e.request_id AND r.account_id IS NOT NULL;
CREATE INDEX usage_events_account_source ON usage_events(account_id,funding_kind,funding_owner_id,created_at);

-- Read projection only. Raw historical rows and their reservation links remain intact.
CREATE VIEW monthly_quotas_effective AS
SELECT q.* FROM monthly_quotas q WHERE q.subject_type NOT IN ('user','account') OR
 (q.subject_type='user' AND NOT EXISTS (
   SELECT 1 FROM billing_account_subjects s WHERE s.user_id=q.subject_id AND s.tenant_id=q.tenant_id))
UNION ALL
SELECT (array_agg(q.id ORDER BY (q.subject_type='account') DESC,q.id))[1],q.tenant_id,
 'account'::text,COALESCE(s.account_id,q.subject_id),q.month,
 COALESCE(max(q.token_limit) FILTER (WHERE q.subject_type='account'),min(NULLIF(q.token_limit,0)),0),
 COALESCE(max(q.cost_limit) FILTER (WHERE q.subject_type='account'),min(NULLIF(q.cost_limit,0)),0),
 sum(q.used_tokens)::bigint,sum(q.used_cost),sum(q.reserved_tokens)::bigint,sum(q.reserved_cost),
 min(q.created_at),max(q.updated_at)
FROM monthly_quotas q LEFT JOIN billing_account_subjects s
 ON q.subject_type='user' AND s.user_id=q.subject_id AND s.tenant_id=q.tenant_id
WHERE q.subject_type='account' OR (q.subject_type='user' AND s.account_id IS NOT NULL)
GROUP BY q.tenant_id,COALESCE(s.account_id,q.subject_id),q.month;
