-- Independent participants' task coordination. This is not an execution queue.
ALTER TABLE collaboration_participants ADD COLUMN membership_version bigint NOT NULL DEFAULT 1;
CREATE FUNCTION bump_collaboration_membership_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.status, OLD.role, OLD.participant_scope, OLD.principal_type, OLD.principal_id)
    IS DISTINCT FROM (NEW.status, NEW.role, NEW.participant_scope, NEW.principal_type, NEW.principal_id) THEN
    NEW.membership_version := OLD.membership_version + 1;
  ELSE
    NEW.membership_version := OLD.membership_version;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER collaboration_membership_version BEFORE UPDATE ON collaboration_participants
FOR EACH ROW EXECUTE FUNCTION bump_collaboration_membership_version();
CREATE TABLE collaboration_work (
  id text PRIMARY KEY,
  collaboration_id text NOT NULL REFERENCES collaborations(id),
  record jsonb NOT NULL,
  CHECK (record->>'id' = id AND record->>'collaborationId' = collaboration_id)
);
CREATE INDEX collaboration_work_page ON collaboration_work(collaboration_id, id);
CREATE TABLE collaboration_work_receipts (
  collaboration_id text NOT NULL REFERENCES collaborations(id),
  actor_id text NOT NULL,
  request_key text NOT NULL,
  digest text NOT NULL,
  work_id text NOT NULL REFERENCES collaboration_work(id),
  result jsonb NOT NULL,
  PRIMARY KEY (collaboration_id, actor_id, request_key)
);
