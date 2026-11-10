ALTER TABLE identity_audit_log DROP CONSTRAINT identity_audit_log_actor_kind_check;
ALTER TABLE identity_audit_log ADD CONSTRAINT identity_audit_log_actor_kind_check
  CHECK (actor_kind IN ('user','service','account'));
CREATE INDEX identity_audit_log_account_subject_idx
  ON identity_audit_log(actor_subject_id,created_at DESC) WHERE actor_kind='account';
