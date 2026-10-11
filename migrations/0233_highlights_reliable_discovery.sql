-- Reliable projections. Queue keys are source identities + event fingerprints,
-- not a second entity-ID strategy; Highlight IDs are allocated by @keeco/ids.
ALTER TABLE highlights ADD COLUMN IF NOT EXISTS source_session_id text;
ALTER TABLE highlights ADD COLUMN IF NOT EXISTS redacted boolean NOT NULL DEFAULT false;
ALTER TABLE highlights ADD COLUMN IF NOT EXISTS evidence_item_ids text[] NOT NULL DEFAULT '{}';
ALTER TABLE highlights ADD COLUMN IF NOT EXISTS curated boolean NOT NULL DEFAULT false;
CREATE TABLE highlight_discovery_jobs (
  stream text NOT NULL CHECK(stream IN ('memory','approvals','semantic')),
  source_id text NOT NULL,
  event_key text NOT NULL,
  session_id text,
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done','failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  error_code text,
  redacted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(stream,source_id,event_key)
);
CREATE INDEX highlight_jobs_pending ON highlight_discovery_jobs(stream,next_attempt_at,created_at)
  WHERE status<>'done';
CREATE TABLE highlight_discovery_preferences (
  session_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE highlight_project_features (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  highlight_id text NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(project_id,highlight_id)
);
-- Preserve existing project curation without changing the highlight identity.
INSERT INTO highlight_project_features(project_id,highlight_id,created_by,created_at)
 SELECT scope_id,id,featured_by,featured_at FROM highlights
 WHERE scope_kind='project' AND featured_at IS NOT NULL AND featured_by IS NOT NULL
 ON CONFLICT DO NOTHING;

CREATE FUNCTION highlight_enqueue_memory() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r memory_records%ROWTYPE; origin_session text;
BEGIN
 SELECT * INTO r FROM memory_records WHERE id=NEW.record_id;
 origin_session := NULLIF(current_setting('keeco.memory_source_session',true),'');
 INSERT INTO highlight_discovery_jobs(stream,source_id,event_key,session_id,payload)
 VALUES('memory',NEW.record_id,NEW.revision::text,origin_session,
   jsonb_build_object('revision',NEW.revision)) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER highlights_memory_event AFTER INSERT ON memory_versions
 FOR EACH ROW EXECUTE FUNCTION highlight_enqueue_memory();

CREATE FUNCTION highlight_enqueue_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid text;
BEGIN
 IF NEW.status='pending' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND ROW(NEW.status,NEW.arguments_digest,NEW.expires_at,NEW.decided_at)
   IS NOT DISTINCT FROM ROW(OLD.status,OLD.arguments_digest,OLD.expires_at,OLD.decided_at) THEN RETURN NEW; END IF;
 SELECT session_id INTO sid FROM agent_runs WHERE id=NEW.run_id;
 IF sid IS NULL THEN RETURN NEW; END IF;
 INSERT INTO highlight_discovery_jobs(stream,source_id,event_key,session_id,payload)
 VALUES('approvals',NEW.run_id || ':' || NEW.call_id,
   NEW.status || ':' || NEW.arguments_digest || ':' || NEW.expires_at::text || ':' || COALESCE(NEW.decided_at::text,''),sid,
   jsonb_build_object('status',NEW.status,'tool',NEW.tool_name,'reason',NEW.reason,
    'decidedBy',NEW.decided_by,'at',NEW.decided_at,'expiresAt',NEW.expires_at,'argumentsDigest',NEW.arguments_digest))
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER highlights_approval_event AFTER INSERT OR UPDATE ON agent_run_tool_approvals
 FOR EACH ROW EXECUTE FUNCTION highlight_enqueue_approval();

CREATE FUNCTION highlight_enqueue_message() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind NOT IN ('user_message','agent_message') THEN RETURN NEW; END IF;
 IF COALESCE(NEW.payload->>'text',NEW.payload->>'excerpt',NEW.payload->>'summary','')='' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.payload IS NOT DISTINCT FROM OLD.payload THEN RETURN NEW; END IF;
 INSERT INTO highlight_discovery_jobs(stream,source_id,event_key,session_id)
 VALUES('semantic',NEW.id,md5(NEW.payload::text),NEW.session_id) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER highlights_message_event AFTER INSERT OR UPDATE ON session_items
 FOR EACH ROW EXECUTE FUNCTION highlight_enqueue_message();

-- Conservative partial-forgetting governance. If old text is removed, old
-- derived prose becomes unavailable in the same source transaction. Event
-- identities survive; this is source lifecycle enforcement, not dismissal.
CREATE FUNCTION highlight_redact_memory() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid text;
BEGIN
 rid:=OLD.id;
 IF TG_OP='UPDATE' AND NOT NEW.deleted AND NEW.body IS NOT DISTINCT FROM OLD.body THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NOT NEW.deleted AND OLD.body IS NOT NULL
    AND position(OLD.body IN COALESCE(NEW.body,''))>0 THEN RETURN NEW; END IF;
 UPDATE highlights SET title='记忆曾发生变化',note=NULL,reason=NULL,excerpt=NULL,
   source_locator=NULL,redacted=true,occurrence=occurrence-'text'-'body',revision=revision+1,updated_at=now()
 WHERE source_kind='memory_record' AND source_id=rid;
 UPDATE highlight_ops SET detail='{}' WHERE highlight_id IN
   (SELECT id FROM highlights WHERE source_kind='memory_record' AND source_id=rid);
 UPDATE highlight_discovery_jobs SET redacted=true WHERE stream='memory' AND source_id=rid;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER highlights_memory_redaction BEFORE UPDATE OR DELETE ON memory_records
 FOR EACH ROW EXECUTE FUNCTION highlight_redact_memory();

CREATE FUNCTION highlight_redact_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE highlights SET title='来源已删除',note=NULL,reason=NULL,excerpt=NULL,
   source_locator=NULL,occurrence='{}',redacted=true,revision=revision+1
 WHERE source_id=OLD.id OR OLD.id=ANY(evidence_item_ids);
 UPDATE highlight_ops SET detail='{}' WHERE highlight_id IN
   (SELECT id FROM highlights WHERE source_id=OLD.id OR OLD.id=ANY(evidence_item_ids));
 RETURN OLD;
END $$;
CREATE TRIGGER highlights_item_redaction BEFORE DELETE ON session_items
 FOR EACH ROW EXECUTE FUNCTION highlight_redact_item();
